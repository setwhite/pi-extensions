/** gh 子进程层：执行器、env、`gh --version` + `gh auth status` 可用性探测（按 command 进程内缓存一次）。 */

import { execFile } from "node:child_process";
import type { GhExecResult, GhExecutor, GhRunOptions } from "../types.ts";

export const GH_MAX_BUFFER = 10 * 1024 * 1024;

/**
 * 默认执行器：execFile 包装，失败归一成 `ok: false`，并留下 code / aborted / killed 供上层分类。
 * 调用方取消时不返回失败结果而是拒绝：结果只说明「被杀了」，不说明 gh 的状态。
 */
export const execGh: GhExecutor = (command, args, options) =>
	new Promise((resolve, reject) => {
		if (options.signal?.aborted === true) {
			reject(abortError());
			return;
		}
		const settle = (result: GhExecResult): void => {
			if (options.signal?.aborted === true) {
				reject(abortError(result.stderr.trim() || result.error));
				return;
			}
			resolve(result);
		};
		try {
			execFile(
				command,
				args,
				{
					timeout: options.timeoutMs,
					maxBuffer: options.maxBuffer,
					env: options.env,
					...(options.signal ? { signal: options.signal } : {}),
				},
				(err, stdout, stderr) =>
					settle({ ok: !err, stdout, stderr, ...failureFields(err) }),
			);
		} catch (error) {
			// Windows 上 execFile 遇到 .cmd/.bat 会同步抛 EINVAL
			settle({ ok: false, stdout: "", stderr: "", ...failureFields(error) });
		}
	});

/** execFile 的错误对象带着判断故障性质的字段；丢掉它们会把超时与 ENOENT 混成一类。 */
function failureFields(
	error: unknown,
): Pick<GhExecResult, "error" | "code" | "aborted" | "killed"> {
	if (error === null || error === undefined) return {};
	const failure = error as NodeJS.ErrnoException & { killed?: boolean };
	const aborted = failure.name === "AbortError" || failure.code === "ABORT_ERR";
	return {
		error: error instanceof Error ? error.message : String(error),
		...(typeof failure.code === "string" ? { code: failure.code } : {}),
		...(aborted ? { aborted: true } : {}),
		...(failure.killed === true ? { killed: true } : {}),
	};
}

/** 取消不是执行失败：抛 AbortError，调用方才能把它与「gh 挂了」分开处理。 */
function abortError(detail?: string): Error {
	const error = new Error(
		detail ? `gh command aborted: ${detail}` : "gh command aborted",
	);
	error.name = "AbortError";
	return error;
}

/** 继承宿主环境：代理变量由 pi 生命周期开始时写进 process.env，子进程直接拿到。 */
export function ghEnv(
	base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
	return { ...base, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" };
}

/** `ok: true` 时带上探测走通的那条路的 env，业务命令必须用同一份。 */
export type GhAvailability =
	| { ok: true; env: NodeJS.ProcessEnv }
	| { ok: false; reason: string };

interface ProbeOptions {
	exec: GhExecutor;
	timeoutMs: number;
	signal?: AbortSignal;
}

/** not-found / auth 是定论；transport 不是——一次网络故障不该把本会话的 GitHub 处理锁死。 */
interface ProbeFailure {
	kind: "not-found" | "auth" | "transport";
	reason: string;
}

const probeCache = new Map<string, Promise<GhAvailability>>();

/** 进程内缓存一次探测，不做逐 URL 探测。取消在入口就拒绝：既不起子进程，也不碰缓存。 */
export function checkGhAvailable(
	command: string,
	options: ProbeOptions,
): Promise<GhAvailability> {
	if (options.signal?.aborted === true) return Promise.reject(abortError());
	const key = command;
	const cached = probeCache.get(key);
	if (cached) return cached;
	const probe = runProbe(command, options).then(
		({ availability, cache }) => {
			if (!cache) probeCache.delete(key);
			return availability;
		},
		(error: unknown) => {
			// 取消与异常都不是结论：连同失败一起把条目清掉，别让一次被中断的探测污染本会话
			probeCache.delete(key);
			throw error;
		},
	);
	probeCache.set(key, probe);
	return probe;
}

/** 清空探测缓存；仅测试用。 */
export function resetGhProbeCache(): void {
	probeCache.clear();
}

/** 一次探测：走通就把同一份 env 交给业务命令。auth 结论可缓存，传输层故障不缓存。 */
async function runProbe(
	command: string,
	options: ProbeOptions,
): Promise<{ availability: GhAvailability; cache: boolean }> {
	const env = ghEnv();
	const outcome = await probeOnce(command, env, options);
	if (!("kind" in outcome))
		return { availability: { ok: true, env }, cache: true };
	return {
		availability: { ok: false, reason: outcome.reason },
		cache: outcome.kind !== "transport",
	};
}

async function probeOnce(
	command: string,
	env: NodeJS.ProcessEnv,
	options: ProbeOptions,
): Promise<{ ok: true } | ProbeFailure> {
	const version = await options.exec(
		command,
		["--version"],
		runOptions(env, options),
	);
	if (!version.ok) return versionFailure(command, version, options.timeoutMs);
	const auth = await options.exec(
		command,
		["auth", "status"],
		runOptions(env, options),
	);
	if (auth.ok) return { ok: true };
	if (auth.aborted === true) throw abortError(shortDetail(auth));
	if (auth.killed === true) {
		return {
			kind: "transport",
			reason: timeoutReason("gh auth status", command, options.timeoutMs),
		};
	}
	const lines = failureLines(auth);
	const authLine = lines.find((line) => looksUnauthenticated(line));
	if (authLine !== undefined) {
		return {
			kind: "auth",
			reason: `gh is not authenticated: ${authLine}. Run gh auth login first.`,
		};
	}
	return {
		kind: "transport",
		reason: `gh cannot reach GitHub: ${lines[0] ?? shortDetail(auth)}. Check the network or pi's httpProxy setting.`,
	};
}

/**
 * `--version` 起不来时，只有 ENOENT / EACCES 是定论：gh 不在或不可执行，换本会话也不会变，可以缓存。
 * 超时、被杀、其它退出码都可能是瞬时的，归传输层故障（不缓存，下次重探）。
 */
function versionFailure(
	command: string,
	result: GhExecResult,
	timeoutMs: number,
): ProbeFailure {
	if (result.aborted === true) throw abortError(shortDetail(result));
	if (result.code === "ENOENT" || result.code === "EACCES") {
		return {
			kind: "not-found",
			reason: `gh command not found (${command}): ${shortDetail(result)}. Install GitHub CLI or change handlers.github.command.`,
		};
	}
	if (result.killed === true) {
		return {
			kind: "transport",
			reason: timeoutReason("gh --version", command, timeoutMs),
		};
	}
	return {
		kind: "transport",
		reason: `gh --version failed (${command}): ${shortDetail(result)}. The next fetch probes again.`,
	};
}

function timeoutReason(
	step: string,
	command: string,
	timeoutMs: number,
): string {
	return `${step} timed out after ${timeoutMs}ms (${command}). Raise handlers.github.timeoutMs or check the network; the next fetch probes again.`;
}

/** gh 的多行输出常以主机名开头；跳过无信息行，留下能当原因用的那几行。 */
function failureLines(result: GhExecResult): string[] {
	return `${result.stderr}\n${result.error ?? ""}`
		.split("\n")
		.map((line) => line.trim().replace(/^[-X!]\s+/, ""))
		.filter((line) => line !== "" && !/^[A-Za-z0-9.-]+$/.test(line));
}

/**
 * 只认明确的未登录证据：网络故障的 stderr 与认证失败没有共同关键词，
 * 认不出来就归传输层（可重试、不缓存），不把「网络不通」说成「没登录」。
 */
export function looksUnauthenticated(detail: string): boolean {
	return /not logged in|not logged into|not authenticated|bad credentials|authentication failed|token[^.\n]{0,40}(?:invalid|expired)|HTTP 40[13]/i.test(
		detail,
	);
}

function runOptions(
	env: NodeJS.ProcessEnv,
	options: ProbeOptions,
): GhRunOptions {
	return {
		timeoutMs: options.timeoutMs,
		maxBuffer: GH_MAX_BUFFER,
		env,
		signal: options.signal,
	};
}

/** 取错误输出首行并限长，用于原因文本。 */
export function shortDetail(result: GhExecResult): string {
	const line =
		(result.stderr || result.error || "").trim().split("\n")[0] ?? "";
	if (line === "") return "unknown error";
	return line.length > 200 ? `${line.slice(0, 200)}…` : line;
}
