/** gh 子进程层：执行器、env、`gh --version` + `gh auth status` 可用性探测（按 command 进程内缓存一次）。 */

import { execFile } from "node:child_process";
import type { GhExecResult, GhExecutor, GhRunOptions } from "../types.ts";

export const GH_MAX_BUFFER = 10 * 1024 * 1024;

/** 默认执行器：execFile 包装，把超时 / ENOENT / 非零退出统一成 `ok: false`。 */
export const execGh: GhExecutor = (command, args, options) =>
	new Promise((resolve) => {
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
				(err, stdout, stderr) => {
					const failure = err as NodeJS.ErrnoException | null;
					resolve({
						ok: !err,
						stdout,
						stderr,
						...(err ? { error: failure?.message ?? String(err) } : {}),
					});
				},
			);
		} catch (error) {
			// Windows 上 execFile 遇到 .cmd/.bat 会同步抛 EINVAL
			resolve({
				ok: false,
				stdout: "",
				stderr: "",
				error: error instanceof Error ? error.message : String(error),
			});
		}
	});

/** 继承宿主环境：代理变量由 pi 生命周期开始时写进 process.env，子进程直接拿到。 */
export function ghEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	return { ...base, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" };
}

/** `ok: true` 时带上探测走通的那条路的 env，业务命令必须用同一份。 */
export type GhAvailability = { ok: true; env: NodeJS.ProcessEnv } | { ok: false; reason: string };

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

/** 进程内缓存一次探测，不做逐 URL 探测。 */
export function checkGhAvailable(command: string, options: ProbeOptions): Promise<GhAvailability> {
	const key = command;
	const cached = probeCache.get(key);
	if (cached) return cached;
	const probe = runProbe(command, options).then(
		({ availability, cache }) => {
			if (!cache) probeCache.delete(key);
			return availability;
		},
		(error: unknown) => {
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
	if (!("kind" in outcome)) return { availability: { ok: true, env }, cache: true };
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
	const version = await options.exec(command, ["--version"], runOptions(env, options));
	if (!version.ok) {
		return {
			kind: "not-found",
			reason: `gh command not found (${command}): ${shortDetail(version)}. Install GitHub CLI or change handlers.github.command.`,
		};
	}
	const auth = await options.exec(command, ["auth", "status"], runOptions(env, options));
	if (auth.ok) return { ok: true };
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

function runOptions(env: NodeJS.ProcessEnv, options: ProbeOptions): GhRunOptions {
	return {
		timeoutMs: options.timeoutMs,
		maxBuffer: GH_MAX_BUFFER,
		env,
		signal: options.signal,
	};
}

/** 取错误输出首行并限长，用于原因文本。 */
export function shortDetail(result: GhExecResult): string {
	const line = (result.stderr || result.error || "").trim().split("\n")[0] ?? "";
	if (line === "") return "unknown error";
	return line.length > 200 ? `${line.slice(0, 200)}…` : line;
}
