import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import { indexPathFor, toolPath } from "../../src/pages/index.ts";
import type { PrewarmStream } from "../../src/prewarm/index.ts";
import { append, prepared, setup } from "./host.ts";
import {
	answer,
	endTurn,
	finishPrewarm,
	pendingAnswer,
	prewarmEntries,
	startPrewarm,
} from "./prewarm.ts";

describe("archive diagnostics", () => {
	it.each(["debug", "warn", "silent"] as const)(
		"counts only successful archive reads per run at %s",
		async (logLevel) => {
			const { host, configPath, pagesDir, manager } = await setup({ logLevel });
			createWiring({ configPath })(host.api);
			await host.fire("session_start");
			await host.fire("agent_start");
			const target = {
				dir: pagesDir,
				sessionId: manager.getSessionId(),
				branchLeafId: "branch",
			};
			const index = indexPathFor(target, 1);
			const page = join(index, "..", "p001-t1-2-1234abcd.md");
			const tool = toolPath(target, "bash", "abcd1234");
			const read = (path: string, isError = false, parentToolCallId?: string) =>
				host.fire("tool_result", {
					toolName: "read",
					input: { path },
					isError,
					parentToolCallId,
					content: [{ type: "text", text: "PRIVATE!" }],
				});
			await read(page);
			await read(page, false, "nested");
			await read(index);
			await read(tool);
			await read(page, true);
			await read(join(index, "..", "README.md"));
			await read(join(pagesDir, "other", "branch", "index-001.md"));
			await read(
				toolPath(
					{ ...target, sessionId: `${target.sessionId}other` },
					"bash",
					"abcd1234",
				),
			);
			expect(host.notifications).toEqual([]);
			await host.fire("agent_settled");
			await host.fire("agent_start");
			await read(page);
			await host.fire("session_start");
			await host.fire("agent_settled");
			expect(host.notifications).toEqual(
				logLevel === "debug"
					? [
							{
								type: "info",
								message:
									"pi-demand-compact: archive reads: 4, distinct files: 3, returned ~8 tokens",
							},
						]
					: [],
			);
			expect(existsSync(pagesDir)).toBe(false);
		},
	);
});

describe("prewarm wiring", () => {
	it("does not wait twice when turn_end times out before settlement", async () => {
		const stream = vi.fn(pendingAnswer);
		const { manager, host, configPath, pagesDir } = await setup({
			stream,
			prewarm: { waitMs: 200 },
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		const [draft] = await endTurn(host);
		expect(draft).toMatchObject({
			entries: [
				{
					type: "compaction",
					summary: expect.stringContaining("## Pages"),
					usage: undefined,
				},
			],
		});
		await host.fire("agent_end");
		expect(
			await host.fire("agent_before_settle", { outcome: "completed" }),
		).toEqual([undefined]);
		expect(
			host.progress.filter((line) => line.includes("Waiting")),
		).toHaveLength(1);
		expect(stream).toHaveBeenCalledTimes(1);
		expect(host.notifications).toHaveLength(1);
		expect(existsSync(pagesDir)).toBe(true);
		await host.fire("session_shutdown");
	});

	it.each([900, 1000])(
		"never starts a request after abort at %i tokens",
		async (tokens) => {
			const stream = vi.fn(pendingAnswer);
			const { manager, host, configPath, pagesDir } = await setup({
				tokens,
				stream,
			});
			prewarmEntries(manager);
			createWiring({ configPath })(host.api);
			await host.fire("turn_end", { outcome: "aborted" });
			await host.fire("agent_end");
			await host.fire("agent_settled", { aborted: true });
			expect(stream).not.toHaveBeenCalled();
			expect(existsSync(pagesDir)).toBe(false);
			expect(host.progress).toEqual(
				tokens === 900 ? [] : [expect.stringContaining("/compact")],
			);
		},
	);

	it.each(["warn", "silent"] as const)(
		"uses local pages on prewarm timeout and respects the %s log level",
		async (logLevel) => {
			const stream = vi.fn(pendingAnswer);
			const { manager, host, configPath } = await setup({
				stream,
				prewarm: { waitMs: 10 },
				logLevel,
			});
			prewarmEntries(manager);
			const before = manager.getBranch().map((entry) => entry.id);
			createWiring({ configPath })(host.api);

			await startPrewarm(host);
			const result = await host.fire("agent_before_settle", {
				outcome: "completed",
			});

			expect(result).toMatchObject([
				{
					entries: [
						{
							type: "compaction",
							details: { pages: [{ from: 1, to: 2 }] },
							usage: undefined,
						},
					],
				},
			]);
			expect(stream).toHaveBeenCalledTimes(1);
			expect(manager.getBranch().map((entry) => entry.id)).toEqual(before);
			expect(host.notifications).toEqual(
				logLevel === "warn"
					? [
							{
								type: "warning",
								message:
									"pi-demand-compact: prewarm timed out; using local page index",
							},
						]
					: [],
			);
			await host.fire("session_shutdown", { reason: "quit" });
		},
	);

	it("respects Esc without blocking later native compaction", async () => {
		const abort = new AbortController();
		const { manager, host, configPath, pagesDir } = await setup({
			signal: abort.signal,
			stream: pendingAnswer,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);

		await startPrewarm(host);
		const pending = host.fire("agent_before_settle", {
			outcome: "completed",
		});
		await vi.waitFor(() =>
			expect(host.progress.at(-1)).toBe("Compact · Waiting for archive…"),
		);
		abort.abort();

		expect(await pending).toEqual([undefined]);
		expect(host.notifications).toEqual([]);
		expect(existsSync(pagesDir)).toBe(false);
		const cancels: (boolean | undefined)[] = [];
		for (let index = 0; index < 3; index += 1) {
			const [result] = (await host.fire("session_before_compact", {
				reason: "threshold",
				preparation: { tokensBefore: 1_500 },
				signal: new AbortController().signal,
			})) as [{ cancel?: boolean } | undefined];
			cancels.push(result?.cancel);
		}
		expect(cancels).toEqual([undefined, undefined, undefined]);
		await host.fire("session_shutdown", { reason: "quit" });
	});

	it("writes nothing when Esc aborts before committing the ready prewarm", async () => {
		const abort = new AbortController();
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			index: { budgetTokens: 20 },
			signal: abort.signal,
		});
		prewarmEntries(manager);
		createWiring({
			configPath,
			prewarm: { stream: () => answer("p001 uuuu") },
		})(host.api);
		await finishPrewarm(host);

		abort.abort();
		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toEqual([undefined]);
		expect(existsSync(pagesDir)).toBe(false);
		expect(host.records).toEqual([]);
	});

	it.each(["none", "switch", "tree", "fork"] as const)(
		"lets native recovery run immediately after interruption: %s",
		async (interruption) => {
			const { manager, host, configPath } = await setup({
				stream: pendingAnswer,
				prewarm: { waitMs: 100 },
			});
			prewarmEntries(manager);
			createWiring({ configPath })(host.api);
			if (interruption !== "none") {
				await startPrewarm(host);
				const oldWait = host.fire("agent_before_settle", {
					outcome: "completed",
				});
				expect(host.progress.at(-1)).toContain("Waiting");
				await host.fire(`session_before_${interruption}`, { reason: "new" });
				if (interruption === "switch") await host.fire("session_start");
				expect(await oldWait).toEqual([undefined]);
				expect(host.notifications).toEqual([]);
			}

			const results: { cancel?: boolean }[] = [];
			for (let index = 0; index < 4; index += 1) {
				const [result] = (await host.fire("session_before_compact", {
					reason: "threshold",
					preparation: { tokensBefore: 1_500 },
					signal: new AbortController().signal,
				})) as [{ cancel?: boolean }];
				results.push(result ?? {});
			}

			expect(results).toEqual(Array.from({ length: 4 }, () => ({})));
		},
	);

	it("discards a prewarm that resolves after Esc", async () => {
		let release = (): void => undefined;
		const reply = new Promise<void>((resolve) => {
			release = resolve;
		});
		const abort = new AbortController();
		const { manager, host, configPath, pagesDir } = await setup({
			prewarm: { waitMs: 5_000 },
			signal: abort.signal,
			stream: (() => ({
				result: async () => {
					await reply;
					return answer("p001 实现落地：页文件怎么写").result();
				},
			})) as unknown as PrewarmStream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await startPrewarm(host);
		const pending = host.fire("agent_before_settle", { outcome: "completed" });
		await vi.waitFor(() =>
			expect(host.progress.at(-1)).toBe("Compact · Waiting for archive…"),
		);
		abort.abort();

		expect(await pending).toEqual([undefined]);
		release();
		await reply;
		// 等取消后的迟到结果走完，确认不会补报失败。
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(existsSync(pagesDir)).toBe(false);
		expect(host.notifications).toEqual([]);
	});

	it("never vetoes native compaction when the hot zone cannot fit", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 600 },
			{ kind: "user", tokens: 600 },
			{ kind: "assistant", tokens: 600 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const results: { cancel?: boolean }[] = [];
		for (let index = 0; index < 6; index += 1) {
			const [result] = (await host.fire("session_before_compact", {
				reason: "threshold",
				preparation: { tokensBefore: 1_500 },
				signal: new AbortController().signal,
			})) as [{ cancel?: boolean }];
			results.push(result ?? {});
		}

		expect(results).toEqual(Array.from({ length: 6 }, () => ({})));
	});

	it("times out without a second request if manual compaction is waiting for a prewarm", async () => {
		const stream = vi.fn(pendingAnswer);
		const { manager, host, configPath, pagesDir } = await setup({
			stream,
			prewarm: { waitMs: 10 },
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await startPrewarm(host);

		const result = await host.fire("session_before_compact", {
			reason: "manual",
			signal: new AbortController().signal,
			preparation: { tokensBefore: 1_500 },
		});

		expect(result).toMatchObject([
			{
				compaction: {
					details: { pages: [{ from: 1, to: 2 }] },
					usage: undefined,
				},
			},
		]);
		expect(stream).toHaveBeenCalledTimes(1);
		expect(host.notifications).toEqual([
			{
				type: "warning",
				message: "pi-demand-compact: prewarm timed out; using local page index",
			},
		]);
		expect(existsSync(pagesDir)).toBe(true);
		await host.fire("session_shutdown", { reason: "quit" });
	});

	it.each(["cancel", "switch"])(
		"does not commit a manual directory after %s and requests again next cycle",
		async (action) => {
			const abort = new AbortController();
			const stream = vi
				.fn<PrewarmStream>()
				.mockReturnValueOnce(pendingAnswer())
				.mockReturnValueOnce(answer("p001 NEW"));
			const { manager, host, configPath, pagesDir } = await setup({
				stream,
			});
			prewarmEntries(manager);
			createWiring({ configPath })(host.api);

			const pending = host.fire("session_before_compact", {
				reason: "manual",
				signal: abort.signal,
				preparation: { tokensBefore: 1_500 },
			});
			await vi.waitFor(() =>
				expect(host.progress.at(-1)).toBe("Compact · Waiting for archive…"),
			);
			if (action === "cancel") abort.abort();
			else await host.fire("session_before_switch", { reason: "new" });

			expect(await pending).toEqual([{ cancel: true }]);
			expect(host.progress).toEqual(["Compact · Waiting for archive…"]);
			expect(host.notifications).toEqual([]);
			expect(existsSync(pagesDir)).toBe(false);

			await host.fire("session_start");
			await startPrewarm(host);
			const [next] = (await host.fire("agent_before_settle", {
				outcome: "completed",
			})) as [{ entries?: { type: string; summary?: string }[] } | undefined];
			expect(stream).toHaveBeenCalledTimes(2);
			expect(next?.entries?.[0]).toMatchObject({
				type: "compaction",
				summary: expect.stringContaining("NEW"),
			});
		},
	);

	it("drops the in-flight prewarm on branch switch and requests again next cycle", async () => {
		let release = (): void => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const stream = vi
			.fn<PrewarmStream>()
			.mockReturnValueOnce(answer("p001 OLD", gate))
			.mockReturnValue(answer("p001 NEW"));
		const { manager, host, configPath, pagesDir } = await setup({ stream });
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);

		await startPrewarm(host);
		await host.fire("session_before_switch", { reason: "new" });
		release();
		await new Promise((resolve) => setImmediate(resolve));
		expect(existsSync(pagesDir)).toBe(false);

		await host.fire("session_start");
		await startPrewarm(host);
		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toMatchObject([
			{
				entries: [
					{
						type: "compaction",
						summary: expect.stringContaining("NEW"),
					},
				],
			},
		]);
		expect(JSON.stringify(result)).not.toContain("OLD");
		expect(stream).toHaveBeenCalledTimes(2);
		expect(host.notifications).toEqual([]);
	});
});

describe("session lifecycle", () => {
	it("reloads the config on every session start", async () => {
		const { host, configPath } = await setup();
		const good = await readFile(configPath, "utf8");
		createWiring({ configPath })(host.api);

		await writeFile(configPath, "{ broken", "utf8");
		await host.fire("session_start");
		expect(host.notifications).toHaveLength(1);
		expect(host.notifications[0]?.message).toContain("config");

		await writeFile(configPath, good, "utf8");
		await host.fire("session_start");
		expect(host.notifications).toHaveLength(1);

		await writeFile(configPath, "{ broken", "utf8");
		await host.fire("session_start");
		expect(host.notifications).toHaveLength(2);
	});
});
