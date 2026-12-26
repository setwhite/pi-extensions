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
	turnCompaction,
} from "./prewarm.ts";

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

		const draft = await turnCompaction(host);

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

		const draft = await turnCompaction(host);

		expect(draft.firstKeptEntryId).toBeNull();
		expect(draft.details).toMatchObject({ pages: [{ from: 1, to: 4 }] });
	});

	it.each(["provider", "timeout", "invalid"])(
		"never retries a %s failure at settle, re-entry or manual compaction",
		async (mode) => {
			const stream = vi.fn<PrewarmStream>(() => {
				if (mode === "timeout") return pendingForever();
				if (mode === "invalid") return answer("no hints");
				throw new Error("rate limit");
			});
			const { manager, host, configPath, pagesDir } = await setup({
				hotZone: 300,
				prewarm: { waitMs: 5 },
				stream,
			});
			prewarmEntries(manager);
			createWiring({ configPath })(host.api);
			await startBackground(host, 900);
			await vi.waitFor(() =>
				expect(host.notifications).toContainEqual({
					type: "warning",
					message: expect.stringContaining(
						mode === "timeout"
							? "timed out"
							: mode === "invalid"
								? "missing hints"
								: "rate limit",
					),
				}),
			);
			await startBackground(host, 900);
			await endTurn(host);
			expect(
				await host.fire("agent_before_settle", { outcome: "completed" }),
			).toEqual([undefined]);
			expect(
				await host.fire("session_before_compact", {
					reason: "manual",
					signal: new AbortController().signal,
				}),
			).toEqual([{ cancel: true }]);
			expect(stream).toHaveBeenCalledTimes(1);
			expect(existsSync(pagesDir)).toBe(false);
			await host.fire("session_start");
			await startBackground(host, 900);
			expect(stream).toHaveBeenCalledTimes(2);
			await host.fire("session_shutdown");
		},
	);

	it("resumes prewarming after successful explicit native compaction", async () => {
		const stream = vi
			.fn<PrewarmStream>()
			.mockImplementationOnce(() => {
				throw new Error("rate limit");
			})
			.mockReturnValueOnce(answer("p001 自动"));
		const { manager, host, configPath } = await setup({ hotZone: 300, stream });
		const ids = prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await startBackground(host, 900);
		await vi.waitFor(() => expect(host.notifications).toHaveLength(1));
		manager.appendCompaction(
			"native summary",
			ids[4] ?? null,
			1500,
			undefined,
			false,
		);
		await host.fire("session_compact", {
			compactionEntry: manager.getLeafEntry(),
			reason: "manual",
			fromExtension: false,
			willRetry: false,
		});
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		await finishPrewarm(host);
		expect(stream).toHaveBeenCalledTimes(2);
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
		expect(
			await host.fire("session_before_compact", {
				reason: "manual",
				signal: new AbortController().signal,
			}),
		).toEqual([{ cancel: true }]);
		expect(stream).toHaveBeenCalledTimes(1);
	});

	it("Esc after prewarm is ready but before commit writes no page", async () => {
		const stream = vi.fn(() => answer("p001 主题"));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			stream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		host.usage.tokens = 1_100;

		const pending = host.fire("agent_before_settle", {
			outcome: "completed",
		});
		host.fireInput("\x1b");

		expect(await pending).toEqual([undefined]);
		expect(existsSync(pagesDir)).toBe(false);
		expect(host.notifications).toContainEqual({
			type: "warning",
			message:
				"Compact · auto compaction disabled for this session (cancelled with Esc)",
		});
		expect(stream).toHaveBeenCalledTimes(1);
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
			prewarm: { stream },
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
