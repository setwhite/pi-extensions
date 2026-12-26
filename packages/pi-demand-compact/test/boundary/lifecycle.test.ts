import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import { indexPathFor, toolPath } from "../../src/pages/index.ts";
import type { PrewarmStream } from "../../src/prewarm/index.ts";
import { setup } from "./host.ts";
import {
	answer,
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

	it.each(["switch", "tree", "fork"] as const)(
		"aborts an in-flight request on %s and lets a new session request again",
		async (interruption) => {
			let release = (): void => undefined;
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			const stream = vi
				.fn<PrewarmStream>()
				.mockReturnValueOnce(answer("p001 OLD", gate))
				.mockReturnValue(answer("p001 NEW"));
			const { manager, host, configPath, pagesDir } = await setup({
				hotZone: 300,
			});
			prewarmEntries(manager);
			createWiring({ configPath, prewarm: { stream } })(host.api);
			await startPrewarm(host);
			await vi.waitFor(() =>
				expect(host.progress).toContain("Compact · Preparing 1 page…"),
			);

			await host.fire(`session_before_${interruption}`, { reason: "new" });
			release();
			await new Promise((resolve) => setImmediate(resolve));
			expect(existsSync(pagesDir)).toBe(false);

			await host.fire("session_start");
			await finishPrewarm(host);
			const settled = await host.fire("agent_before_settle", {
				outcome: "completed",
			});
			expect(stream).toHaveBeenCalledTimes(2);
			expect(JSON.stringify(settled)).toContain("NEW");
		},
	);

	it("does not write or notify after session shutdown", async () => {
		let release = (): void => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const stream = () => answer("p001 主题", gate);
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
		});
		prewarmEntries(manager);
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await startPrewarm(host);
		await vi.waitFor(() =>
			expect(host.progress).toContain("Compact · Preparing 1 page…"),
		);
		const progressLength = host.progress.length;
		await host.fire("session_shutdown", { reason: "quit" });
		release();
		await new Promise((resolve) => setImmediate(resolve));
		expect(host.progress).toHaveLength(progressLength);
		expect(host.notifications).toEqual([]);
		expect(existsSync(pagesDir)).toBe(false);
	});

	it("aborting a manual wait never grants another request", async () => {
		const abort = new AbortController();
		const stream = vi
			.fn<PrewarmStream>()
			.mockReturnValueOnce(pendingAnswer())
			.mockReturnValueOnce(answer("p001 新"));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
		});
		prewarmEntries(manager);
		createWiring({ configPath, prewarm: { stream } })(host.api);

		await startPrewarm(host);
		const pending = host.fire("session_before_compact", {
			reason: "manual",
			preparation: { tokensBefore: 1500 },
			signal: abort.signal,
		});
		await vi.waitFor(() =>
			expect(host.progress).toContain(
				"Compact · Waiting for compaction… · Esc to cancel",
			),
		);
		abort.abort();
		expect(await pending).toEqual([{ cancel: true }]);
		expect(existsSync(pagesDir)).toBe(false);

		const [next] = (await host.fire("session_before_compact", {
			reason: "manual",
			preparation: { tokensBefore: 1500 },
			signal: new AbortController().signal,
		})) as [{ compaction?: { summary: string } }];
		expect(stream).toHaveBeenCalledTimes(1);
		expect(next).toEqual({ cancel: true });
	});
});
