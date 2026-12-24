import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import type { PrewarmStream } from "../../src/prewarm/index.ts";
import { append, setup } from "./host.ts";
import {
	answer,
	endTurn,
	finishPrewarm,
	prewarmEntries,
	settleCompaction,
} from "./prewarm.ts";

const fastRetry = { sleep: async () => undefined };

describe("compaction lifecycle", () => {
	it("triggers at watermark minus hot zone and commits cold pages plus verbatim hot zone at watermark", async () => {
		const stream = vi.fn(() => answer("p001 主题"));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			stream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		expect(existsSync(pagesDir)).toBe(false);
		expect(host.progress).toContain("Compact · Preparing 1 page…");

		const future = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		const draft = await settleCompaction(host);

		expect(stream).toHaveBeenCalledTimes(1);
		expect(draft.firstKeptEntryId).toBe(future[0]);
		expect(draft.details).toMatchObject({ pages: [{ from: 1, to: 6 }] });
		expect(draft.summary).toContain(".md` 主题");
		expect(draft.usage).toMatchObject({ totalTokens: 2 });
		const page = (draft.details as { pages: { path: string }[] }).pages[0];
		expect(await readFile(page?.path ?? "", "utf8")).toContain("## t1  user");
		expect(existsSync(pagesDir)).toBe(true);
	});

	it("does not start a request below watermark minus hot zone", async () => {
		const stream = vi.fn(() => answer("p001 主题"));
		const { manager, host, configPath, pagesDir } = await setup({
			tokens: 500,
			hotZone: 300,
			stream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);

		await endTurn(host);

		expect(stream).not.toHaveBeenCalled();
		expect(host.progress).toEqual([]);
		expect(existsSync(pagesDir)).toBe(false);
	});

	it("does not start a request when usage is unknown and history is below the trigger", async () => {
		const stream = vi.fn(() => answer("p001 主题"));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			stream,
		});
		prewarmEntries(manager);
		host.usage.tokens = null;
		createWiring({ configPath })(host.api);

		await endTurn(host);

		expect(stream).not.toHaveBeenCalled();
		expect(existsSync(pagesDir)).toBe(false);
	});

	it("waits at the watermark for the in-flight background request", async () => {
		let release = (): void => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const stream = vi.fn(() => answer("p001 主题", gate));
		const { manager, host, configPath } = await setup({
			hotZone: 300,
			prewarm: { waitMs: 5_000 },
			stream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await startBackground(host, 900);
		await vi.waitFor(() =>
			expect(host.progress).toContain("Compact · Preparing 1 page…"),
		);

		const pending = settleCompaction(host);
		await vi.waitFor(() =>
			expect(host.progress).toContain(
				"Compact · Waiting for compaction… · Esc to cancel",
			),
		);
		release();
		const draft = await pending;

		expect(stream).toHaveBeenCalledTimes(1);
		expect(draft.summary).toContain("主题");
	});

	it("keeps the last complete turn as hot zone when one turn crosses both lines", async () => {
		const stream = vi.fn(() => answer("p001 主题"));
		const { manager, host, configPath } = await setup({
			tokens: 1_000,
			hotZone: 300,
			stream,
		});
		const ids = prewarmEntries(manager);
		createWiring({ configPath })(host.api);

		const draft = await settleCompaction(host);

		expect(stream).toHaveBeenCalledTimes(1);
		expect(draft.firstKeptEntryId).toBe(ids[4]);
		expect(draft.details).toMatchObject({ pages: [{ from: 1, to: 4 }] });
	});

	it("folds an oversized single turn into cold pages with an empty hot zone", async () => {
		const stream = vi.fn(() => answer("p001 主题"));
		const { manager, host, configPath } = await setup({
			tokens: 1_500,
			hotZone: 300,
			stream,
		});
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 600 },
			{ kind: "assistant", tokens: 600 },
		]);
		createWiring({ configPath })(host.api);

		const draft = await settleCompaction(host);

		expect(draft.firstKeptEntryId).toBeNull();
		expect(draft.details).toMatchObject({ pages: [{ from: 1, to: 4 }] });
	});

	it("retries failures with exponential backoff, closes auto for the session, keeps manual and restores on new session", async () => {
		let calls = 0;
		const stream = vi.fn<PrewarmStream>(() => {
			calls += 1;
			if (calls <= 4) throw new Error("rate limit");
			if (calls === 5) return answer("p001 手动成功");
			return answer("p002 新会话");
		});
		const sleeps: number[] = [];
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
		});
		prewarmEntries(manager);
		createWiring({
			configPath,
			prewarm: {
				stream,
				sleep: async (ms) => {
					sleeps.push(ms);
				},
			},
		})(host.api);

		await startBackground(host, 900);
		await vi.waitFor(() =>
			expect(host.notifications).toContainEqual(
				expect.objectContaining({
					type: "warning",
					message: expect.stringContaining(
						"auto compaction disabled for this session (retries exhausted: rate limit)",
					),
				}),
			),
		);
		expect(sleeps).toEqual([1000, 2000, 4000]);
		expect(stream).toHaveBeenCalledTimes(4);
		expect(host.progress.filter((line) => line.includes("Retry"))).toHaveLength(
			3,
		);
		expect(existsSync(pagesDir)).toBe(false);

		const settled = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		expect(settled).toEqual([undefined]);
		expect(stream).toHaveBeenCalledTimes(4);

		const [manual] = (await host.fire("session_before_compact", {
			reason: "manual",
			preparation: { tokensBefore: 1500 },
			signal: new AbortController().signal,
		})) as [{ compaction?: { summary: string } }];
		expect(stream).toHaveBeenCalledTimes(5);
		expect(manual?.compaction?.summary).toContain("手动成功");

		await host.fire("session_start");
		host.progress.length = 0;
		await startBackground(host, 900);
		await vi.waitFor(() =>
			expect(host.progress).toContain("Compact · 1 page ready"),
		);
		expect(stream).toHaveBeenCalledTimes(6);
	});

	it("restores auto compaction after a successful manual compaction", async () => {
		let calls = 0;
		const stream = vi.fn<PrewarmStream>(() => {
			calls += 1;
			if (calls <= 4) throw new Error("rate limit");
			if (calls === 5) return answer("p001 手动");
			return answer("p002 自动");
		});
		const { manager, host, configPath } = await setup({
			hotZone: 300,
		});
		prewarmEntries(manager);
		createWiring({
			configPath,
			prewarm: { stream, sleep: async () => undefined },
		})(host.api);

		host.usage.tokens = 900;
		await endTurn(host);
		await vi.waitFor(() =>
			expect(host.notifications).toContainEqual(
				expect.objectContaining({
					message: expect.stringContaining(
						"auto compaction disabled for this session",
					),
				}),
			),
		);
		expect(stream).toHaveBeenCalledTimes(4);

		const [manual] = (await host.fire("session_before_compact", {
			reason: "manual",
			preparation: { tokensBefore: 1_500 },
			signal: new AbortController().signal,
		})) as [{ compaction?: Record<string, unknown> }];
		if (manual?.compaction === undefined)
			throw new Error("missing manual compaction");
		manager.appendCompaction(
			manual.compaction.summary as string,
			manual.compaction.firstKeptEntryId as string | null,
			1_500,
			manual.compaction.details,
			true,
			manual.compaction.usage as Parameters<typeof manager.appendCompaction>[5],
		);
		await host.fire("session_compact", {
			compactionEntry: manager.getLeafEntry(),
			reason: "manual",
			fromExtension: true,
			willRetry: false,
		});
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);

		await endTurn(host);
		await vi.waitFor(() => expect(stream).toHaveBeenCalledTimes(6));
	});

	it("treats timeout as failure, retries, then closes auto without local fallback", async () => {
		const stream = vi.fn(() => pendingForever()) as unknown as PrewarmStream;
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			prewarm: { waitMs: 5 },
		});
		prewarmEntries(manager);
		createWiring({
			configPath,
			prewarm: { stream, sleep: async () => undefined },
		})(host.api);

		await startBackground(host, 900);
		await vi.waitFor(() =>
			expect(host.notifications).toContainEqual(
				expect.objectContaining({
					type: "warning",
					message: expect.stringContaining(
						"retries exhausted: timed out after 5ms",
					),
				}),
			),
		);
		expect(stream).toHaveBeenCalledTimes(4);
		expect(existsSync(pagesDir)).toBe(false);
	});

	it("closes auto on Esc while waiting and aborts the in-flight request", async () => {
		let release = (): void => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const stream = vi
			.fn<PrewarmStream>()
			.mockReturnValueOnce(answer("p001 慢", gate))
			.mockReturnValueOnce(answer("p001 手动"));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			prewarm: { waitMs: 5_000 },
		});
		prewarmEntries(manager);
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await startBackground(host, 900);
		await vi.waitFor(() =>
			expect(host.progress).toContain("Compact · Preparing 1 page…"),
		);

		const pending = host.fire("agent_before_settle", {
			outcome: "completed",
		});
		await vi.waitFor(() =>
			expect(host.progress).toContain(
				"Compact · Waiting for compaction… · Esc to cancel",
			),
		);
		host.fireInput("\x1b");
		expect(await pending).toEqual([undefined]);
		expect(host.notifications).toContainEqual({
			type: "warning",
			message:
				"Compact · auto compaction disabled for this session (cancelled with Esc)",
		});
		expect(existsSync(pagesDir)).toBe(false);
		release();

		await endTurn(host);
		expect(stream).toHaveBeenCalledTimes(1);
		const [manual] = (await host.fire("session_before_compact", {
			reason: "manual",
			preparation: { tokensBefore: 1500 },
			signal: new AbortController().signal,
		})) as [{ compaction?: { summary: string } }];
		expect(stream).toHaveBeenCalledTimes(2);
		expect(manual?.compaction?.summary).toContain("手动");
	});

	it("retries invalid model output with a correction and succeeds when fixed", async () => {
		const prompts: string[] = [];
		const stream = vi.fn<PrewarmStream>((_model, context) => {
			const last = context.messages.at(-1);
			prompts.push(
				typeof last?.content === "string"
					? last.content
					: JSON.stringify(last?.content),
			);
			return prompts.length === 1
				? answer("p001 一")
				: answer("p001 一\np002 二\np003 三");
		});
		const { manager, host, configPath } = await setup({
			hotZone: 300,
			minPageTokens: 100,
		});
		prewarmEntries(manager);
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
		expect(stream).toHaveBeenCalledTimes(2);
		expect(prompts[1]).toContain("Previous reply was invalid");
		const draft = await settleCompaction(host);
		expect(draft.details).toMatchObject({
			pages: [{ number: 1 }, { number: 2 }, { number: 3 }],
		});
	});

	it("hides progress notices when ui.notices is false but still shows failure close warnings", async () => {
		const stream = vi.fn(() => {
			throw new Error("boom");
		}) as unknown as PrewarmStream;
		const { manager, host, configPath } = await setup({
			hotZone: 300,
			ui: { notices: false },
		});
		prewarmEntries(manager);
		createWiring({
			configPath,
			prewarm: { stream, ...fastRetry },
		})(host.api);
		await startBackground(host, 900);
		await vi.waitFor(() =>
			expect(host.notifications).toContainEqual(
				expect.objectContaining({
					type: "warning",
					message: expect.stringContaining("auto compaction disabled"),
				}),
			),
		);
		expect(host.progress).toEqual([]);
	});
});

function pendingForever(): ReturnType<PrewarmStream> {
	return {
		result: () => new Promise(() => undefined),
	} as unknown as ReturnType<PrewarmStream>;
}

async function startBackground(
	host: Parameters<typeof endTurn>[0],
	tokens: number,
) {
	const before = host.usage.tokens;
	host.usage.tokens = tokens;
	try {
		await endTurn(host);
	} finally {
		host.usage.tokens = before;
	}
}
