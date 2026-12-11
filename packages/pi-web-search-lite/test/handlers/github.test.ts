import { EventEmitter, once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	execGh,
	GH_MAX_BUFFER,
	ghEnv,
	looksUnauthenticated,
	resetGhProbeCache,
} from "../../src/handlers/github/gh.ts";
import { githubHandler } from "../../src/handlers/github/index.ts";
import type {
	GhExecResult,
	GhExecutor,
	HandlerContext,
	HandlerOutcome,
	HandlerSkip,
	HandlerSuccess,
} from "../../src/handlers/types.ts";
import { baseContext, ghStub, ISSUE, RELEASE } from "./fixtures.ts";

beforeEach(() => resetGhProbeCache());

function ok(stdout: string): GhExecResult {
	return { ok: true, stdout, stderr: "" };
}

function asSkip(outcome: HandlerOutcome): HandlerSkip {
	expect(outcome?.kind).toBe("skipped");
	return outcome as HandlerSkip;
}

function asHandled(outcome: HandlerOutcome): HandlerSuccess {
	expect(outcome?.kind).toBe("handled");
	return outcome as HandlerSuccess;
}

/** handlers/ 全部源码文本：静态断言该层不依赖 fs，作为「不落盘」的证据。 */
function handlerSourceFiles(): Array<{ path: string; text: string }> {
	const walk = (dir: string): string[] =>
		readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
			entry.isDirectory()
				? walk(join(dir, entry.name))
				: [join(dir, entry.name)],
		);
	return walk(join(import.meta.dirname, "..", "..", "src", "handlers"))
		.filter((path) => path.endsWith(".ts"))
		.map((path) => ({ path, text: readFileSync(path, "utf-8") }));
}

describe("github handler：gh 不可用", () => {
	let fetchSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		fetchSpy = vi.spyOn(globalThis, "fetch");
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("gh 不在 PATH 时返回 skipped 并给出原因，且不发起任何 HTTP 请求", async () => {
		const stub = ghStub({
			version: {
				ok: false,
				stdout: "",
				stderr: "",
				error: "spawn gh ENOENT",
				code: "ENOENT",
			},
		});

		const skip = asSkip(
			await githubHandler.run(
				new URL("https://github.com/o/r"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(skip.handler).toBe("github");
		expect(skip.reason).toContain("gh");
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(stub.calls.length).toBeGreaterThan(0);
	});

	it("gh 未登录时返回 skipped 并提示 gh auth login", async () => {
		const stub = ghStub({
			auth: {
				ok: false,
				stdout: "",
				stderr: "You are not logged into any GitHub hosts.",
				error: "exit 1",
			},
		});

		const skip = asSkip(
			await githubHandler.run(
				new URL("https://github.com/o/r"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(skip.reason).toContain("not authenticated");
		expect(skip.reason).toContain("gh auth login");
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("可用性探测只执行一次，后续调用走缓存", async () => {
		const stub = ghStub({ reply: () => ok(JSON.stringify(ISSUE)) });
		const ctx = baseContext({ execGh: stub.exec });

		await githubHandler.run(new URL("https://github.com/o/r/issues/7"), ctx);
		await githubHandler.run(new URL("https://github.com/o/r/issues/7"), ctx);

		expect(stub.calls.map((args) => args[0])).toEqual([
			"--version",
			"auth",
			"issue",
			"issue",
		]);
	});

	it("handlers.github.enabled 为 false 时不探测也不执行", async () => {
		const stub = ghStub();
		const ctx: HandlerContext = baseContext({
			execGh: stub.exec,
			github: {
				enabled: false,
				command: "gh",
				timeoutMs: 10_000,
				maxChars: 150_000,
			},
		});

		const skip = asSkip(
			await githubHandler.run(new URL("https://github.com/o/r"), ctx),
		);

		expect(skip.reason).toContain("enabled");
		expect(stub.calls).toEqual([]);
	});
});

describe("github handler：探测失败", () => {
	it("网络故障不缓存：下一次仍然重新探测，原因不谎报未登录", async () => {
		let authProbes = 0;
		const exec: GhExecutor = async (_command, args) => {
			if (args[0] === "--version") return ok("gh version 2.60.0");
			authProbes += 1;
			return {
				ok: false,
				stdout: "",
				stderr: "dial tcp 140.82.112.6:443: i/o timeout",
				error: "exit 1",
			};
		};
		const ctx = baseContext({ execGh: exec });

		const first = asSkip(
			await githubHandler.run(new URL("https://github.com/o/r"), ctx),
		);
		const second = asSkip(
			await githubHandler.run(new URL("https://github.com/o/r"), ctx),
		);

		expect(first.reason).toContain("cannot reach GitHub");
		expect(first.reason).not.toContain("not authenticated");
		expect(second.reason).toContain("cannot reach GitHub");
		expect(authProbes).toBe(2);
	});

	it("gh 未登录后无需重载，登录成功就恢复 GitHub 抓取", async () => {
		let loggedIn = false;
		const exec: GhExecutor = async (_command, args) => {
			if (args[0] === "--version") return ok("gh version");
			if (args[0] !== "auth") return ok(JSON.stringify(ISSUE));
			return loggedIn
				? ok("Logged in")
				: {
						ok: false,
						stdout: "",
						stderr: "You are not logged into any GitHub hosts.",
					};
		};
		const ctx = baseContext({ execGh: exec });
		const url = new URL("https://github.com/o/r/issues/7");

		expect(asSkip(await githubHandler.run(url, ctx)).reason).toContain(
			"not authenticated",
		);
		loggedIn = true;
		expect(asHandled(await githubHandler.run(url, ctx)).title).toContain("#7");
	});

	it("ENOENT 是定论：归 not-found 并缓存，第二次不再探测", async () => {
		const stub = ghStub({
			version: {
				ok: false,
				stdout: "",
				stderr: "",
				error: "spawn gh ENOENT",
				code: "ENOENT",
			},
		});
		const ctx = baseContext({ execGh: stub.exec });

		const first = asSkip(
			await githubHandler.run(new URL("https://github.com/o/r"), ctx),
		);
		const second = asSkip(
			await githubHandler.run(new URL("https://github.com/o/r"), ctx),
		);

		expect(first.reason).toContain("gh command not found (gh)");
		expect(first.reason).toContain(
			"Install GitHub CLI or change handlers.github.command.",
		);
		expect(second.reason).toBe(first.reason);
		expect(stub.calls.map((args) => args[0])).toEqual(["--version"]);
	});

	it("EACCES 也是定论：归 not-found 并缓存", async () => {
		const stub = ghStub({
			version: {
				ok: false,
				stdout: "",
				stderr: "",
				error: "spawn gh EACCES",
				code: "EACCES",
			},
		});
		const ctx = baseContext({ execGh: stub.exec });

		const first = asSkip(
			await githubHandler.run(new URL("https://github.com/o/r"), ctx),
		);
		const second = asSkip(
			await githubHandler.run(new URL("https://github.com/o/r"), ctx),
		);

		expect(first.reason).toContain("gh command not found (gh)");
		expect(first.reason).toContain("spawn gh EACCES");
		expect(second.reason).toBe(first.reason);
		expect(stub.calls.map((args) => args[0])).toEqual(["--version"]);
	});

	it("超时被杀不算 not-found：归传输层故障且不缓存", async () => {
		const stub = ghStub({
			version: {
				ok: false,
				stdout: "",
				stderr: "",
				error: "Command failed: gh --version",
				code: "ETIMEDOUT",
				killed: true,
			},
		});
		const ctx = baseContext({ execGh: stub.exec });

		const first = asSkip(
			await githubHandler.run(new URL("https://github.com/o/r"), ctx),
		);
		const second = asSkip(
			await githubHandler.run(new URL("https://github.com/o/r"), ctx),
		);

		expect(first.reason).toContain("gh --version timed out after 10000ms (gh)");
		expect(first.reason).toContain("handlers.github.timeoutMs");
		expect(first.reason).not.toContain("not found");
		expect(second.reason).toBe(first.reason);
		expect(stub.calls.map((args) => args[0])).toEqual([
			"--version",
			"--version",
		]);
	});

	it("其它退出码也不算 not-found：归传输层故障且不缓存", async () => {
		const stub = ghStub({
			version: {
				ok: false,
				stdout: "",
				stderr: "runtime failure: exec format error",
				code: "EINVAL",
			},
		});
		const ctx = baseContext({ execGh: stub.exec });

		const first = asSkip(
			await githubHandler.run(new URL("https://github.com/o/r"), ctx),
		);
		const second = asSkip(
			await githubHandler.run(new URL("https://github.com/o/r"), ctx),
		);

		expect(first.reason).toContain(
			"gh --version failed (gh): runtime failure: exec format error",
		);
		expect(first.reason).not.toContain("not found");
		expect(second.reason).toBe(first.reason);
		expect(stub.calls.map((args) => args[0])).toEqual([
			"--version",
			"--version",
		]);
	});
});

describe("github handler：取消", () => {
	it("signal 已取消时抛 AbortError，不起子进程也不写缓存", async () => {
		const controller = new AbortController();
		const stub = ghStub({ reply: () => ok(JSON.stringify(ISSUE)) });
		controller.abort();

		await expect(
			githubHandler.run(
				new URL("https://github.com/o/r/issues/7"),
				baseContext({ execGh: stub.exec, signal: controller.signal }),
			),
		).rejects.toMatchObject({ name: "AbortError" });
		expect(stub.calls).toEqual([]);

		// 缓存没被写坏或写脏：下一次没取消的调用照常走通
		const handled = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/issues/7"),
				baseContext({ execGh: stub.exec }),
			),
		);
		expect(handled.title).toContain("#7");
	});

	it("并行的 GitHub 请求不共用另一条请求的取消信号", async () => {
		const first = new AbortController();
		const probe = new EventEmitter();
		const started = once(probe, "started");
		const exec: GhExecutor = async (_command, args, options) => {
			if (args[0] === "--version" && options.signal === first.signal) {
				probe.emit("started");
				await once(first.signal, "abort");
				options.signal.throwIfAborted();
			}
			return ok(args[0] === "issue" ? JSON.stringify(ISSUE) : "OK");
		};
		const url = new URL("https://github.com/o/r/issues/7");
		const cancelled = githubHandler.run(
			url,
			baseContext({ execGh: exec, signal: first.signal }),
		);
		await started;
		const active = githubHandler.run(url, baseContext({ execGh: exec }));
		const settled = Promise.allSettled([cancelled, active]);
		first.abort();

		expect(await settled).toMatchObject([
			{ status: "rejected", reason: { name: "AbortError" } },
			{ status: "fulfilled", value: { kind: "handled" } },
		]);
	});

	it("探测途中被取消：向上抛并不写缓存，下一次重新探测", async () => {
		const controller = new AbortController();
		let versionProbes = 0;
		let authProbes = 0;
		const exec: GhExecutor = async (_command, args) => {
			if (args[0] === "--version") {
				versionProbes += 1;
				if (versionProbes === 1) {
					controller.abort();
					return {
						ok: false,
						stdout: "",
						stderr: "",
						error: "The operation was aborted",
						code: "ABORT_ERR",
						aborted: true,
					};
				}
				return ok("gh version 2.60.0");
			}
			if (args[0] === "auth") {
				authProbes += 1;
				return ok("Logged in");
			}
			return ok(JSON.stringify(ISSUE));
		};

		await expect(
			githubHandler.run(
				new URL("https://github.com/o/r/issues/7"),
				baseContext({ execGh: exec, signal: controller.signal }),
			),
		).rejects.toMatchObject({ name: "AbortError" });

		const handled = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/issues/7"),
				baseContext({ execGh: exec }),
			),
		);
		expect(handled.title).toContain("#7");
		expect(versionProbes).toBe(2);
		expect(authProbes).toBe(1);
	});
});

describe("github handler：gh 可用", () => {
	it("issue：调用 gh issue view 并渲染 markdown，不 clone 不落盘", async () => {
		const stub = ghStub({ reply: () => ok(JSON.stringify(ISSUE)) });
		const result = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/issues/7"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(result.title).toContain("#7");
		expect(result.content).toContain("打开设置页就白屏。");
		expect(result.content).toContain("@bob");
		expect(stub.calls[2]).toEqual(
			expect.arrayContaining(["issue", "view", "7", "--repo", "o/r"]),
		);
		expect(
			stub.calls.some((args) => args.includes("clone") || args.includes("git")),
		).toBe(false);
		const offenders = handlerSourceFiles()
			.filter((file) => /\bnode:fs\b|from\s+["']fs["']/.test(file.text))
			.map((file) => file.path);
		expect(offenders).toEqual([]);
	});

	it("release：tag 走 -- 分界，不被 gh 当开关解析", async () => {
		const stub = ghStub({ reply: () => ok(JSON.stringify(RELEASE)) });
		const result = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/releases/tag/--repo"),
				baseContext({ execGh: stub.exec }),
			),
		);
		const args = stub.calls[2] ?? [];

		expect(args.slice(0, 2)).toEqual(["release", "view"]);
		expect(args).toContain("--json");
		expect(args.at(-2)).toBe("--");
		expect(args.at(-1)).toBe("--repo");
		expect(result.content).toContain("修复若干问题");
	});

	it("gh 版本不认字段时回退 core 字段集", async () => {
		let issueViews = 0;
		const stub = ghStub({
			reply: () => {
				issueViews += 1;
				if (issueViews === 1)
					return {
						ok: false,
						stdout: "",
						stderr: "unknown JSON field: stateReason",
						error: "exit 1",
					};
				return ok(JSON.stringify(ISSUE));
			},
		});

		const result = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/issues/7"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(issueViews).toBe(2);
		expect(stub.calls.at(-1)?.join(",")).not.toContain("stateReason");
		expect(result.content).toContain("崩溃：设置页空白");
	});

	it("主命令失败时返回 skipped 并带上 gh 的错误输出", async () => {
		const stub = ghStub({
			reply: () => ({
				ok: false,
				stdout: "",
				stderr: "could not resolve to a Repository",
				error: "exit 1",
			}),
		});

		const skip = asSkip(
			await githubHandler.run(
				new URL("https://github.com/o/r"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(skip.reason).toContain("could not resolve to a Repository");
	});
});

describe("github handler：commit / compare / actions run", () => {
	it("commit：投影在 gh 侧完成，正文原样当结果", async () => {
		const stub = ghStub({
			reply: () => ok("- Author: alice <a@b>\n- Date: 2026-01-01"),
		});
		const result = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/commit/58fddbe"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(stub.calls[2]?.slice(0, 2)).toEqual([
			"api",
			"repos/o/r/commits/58fddbe",
		]);
		expect(stub.calls[2]).toContain("--jq");
		expect(result.title).toBe("o/r@58fddbe");
		expect(result.content).toContain("Author: alice");
	});

	it("compare：spec 整段进 api 路径", async () => {
		const stub = ghStub({ reply: () => ok("- Status: ahead") });
		const result = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/compare/main...feature%2Fx"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(stub.calls[2]?.slice(0, 2)).toEqual([
			"api",
			"repos/o/r/compare/main...feature/x",
		]);
		expect(result.title).toBe("o/r main...feature/x");
	});

	it("actions run：第二步只取失败日志，失败时保留第一步", async () => {
		const stub = ghStub({
			reply: (args) =>
				args.includes("--log-failed")
					? {
							ok: false,
							stdout: "",
							stderr: "no failed steps",
							error: "exit 1",
						}
					: ok("JOBS\nX test in 30s"),
		});
		const result = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/actions/runs/42652602921"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(stub.calls[2]).toEqual([
			"run",
			"view",
			"42652602921",
			"--repo",
			"o/r",
		]);
		expect(stub.calls[3]).toEqual([
			"run",
			"view",
			"42652602921",
			"--repo",
			"o/r",
			"--log-failed",
		]);
		expect(result.content).toBe("JOBS\nX test in 30s");
	});

	it("blob 取到二进制时返回 skipped，交给提取器链", async () => {
		const stub = ghStub({ reply: () => ok("\u0000\u0001PNG\uFFFD") });
		const skip = asSkip(
			await githubHandler.run(
				new URL("https://github.com/o/r/blob/main/assets/cover.png"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(skip.reason).toContain("binary");
	});

	it("blob 取到文本时照常渲染", async () => {
		const stub = ghStub({ reply: () => ok("const a = 1;") });
		const result = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/blob/main/src/a.ts"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(result.content).toContain("const a = 1;");
	});
});

describe("looksUnauthenticated", () => {
	it("认明确的未登录，不认网络故障", () => {
		expect(
			looksUnauthenticated("You are not logged into any GitHub hosts."),
		).toBe(true);
		expect(looksUnauthenticated("HTTP 401: Bad credentials")).toBe(true);
		// 实测代理不通时的原话：形状像认证失败，所以带代理的探测结果不能当定论
		expect(looksUnauthenticated("The token in keyring is invalid.")).toBe(true);
		expect(
			looksUnauthenticated(
				"error connecting to api.github.com: check your internet connection",
			),
		).toBe(false);
		expect(looksUnauthenticated("dial tcp 140.82.112.6:443: i/o timeout")).toBe(
			false,
		);
		expect(looksUnauthenticated("The operation was aborted")).toBe(false);
	});
});

describe("execGh", () => {
	it("命令不存在时归一化为 ok: false，并保留 code", async () => {
		const result = await execGh("gh-definitely-missing-xyz", ["--version"], {
			timeoutMs: 5_000,
			maxBuffer: GH_MAX_BUFFER,
			env: {},
		});

		expect(result.ok).toBe(false);
		expect(result.code).toBe("ENOENT");
		expect(result.aborted).toBeUndefined();
		expect(`${result.error ?? ""}${result.stderr}`).toMatch(/ENOENT/i);
	});

	it("超时被杀时把 killed 带出来", async () => {
		const result = await execGh(
			process.execPath,
			["-e", "setTimeout(() => {}, 5000)"],
			{
				timeoutMs: 50,
				maxBuffer: GH_MAX_BUFFER,
				env: {},
			},
		);

		expect(result.ok).toBe(false);
		expect(result.killed).toBe(true);
	});

	it("signal 已取消时以 AbortError 拒绝，不启动子进程", async () => {
		const controller = new AbortController();
		controller.abort();

		await expect(
			execGh(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
				timeoutMs: 5_000,
				maxBuffer: GH_MAX_BUFFER,
				env: {},
				signal: controller.signal,
			}),
		).rejects.toMatchObject({ name: "AbortError" });
	});
});

describe("ghEnv", () => {
	it("注入 GH_PROMPT_DISABLED / GIT_TERMINAL_PROMPT，宿主环境变量原样继承", () => {
		const env = ghEnv({ HTTPS_PROXY: "http://127.0.0.1:7890", PATH: "/bin" });

		expect(env.GH_PROMPT_DISABLED).toBe("1");
		expect(env.GIT_TERMINAL_PROMPT).toBe("0");
		expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:7890");
		expect(env.PATH).toBe("/bin");
	});
});
