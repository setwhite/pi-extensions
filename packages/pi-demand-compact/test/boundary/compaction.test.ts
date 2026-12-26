import { existsSync } from "node:fs";
import type { AgentBeforeSettleEventResult } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import type { PrewarmStream } from "../../src/prewarm/index.ts";
import { append, hostOf, setup } from "./host.ts";
import {
	answer,
	appendSettledCompaction,
	endTurn,
	finishPrewarm,
	prewarmEntries,
	settleCompaction,
	USAGE_HELPER,
} from "./prewarm.ts";

describe("compaction decisions", () => {
	it("changes nothing below watermark minus hot zone", async () => {
		const { manager, host, configPath } = await setup({ tokens: 100 });
		const ids = append(manager, [
			{ kind: "user", tokens: 20 },
			{ kind: "assistant", tokens: 20 },
		]);
		const stream = vi.fn(() => answer("p001 x"));
		createWiring({ configPath, prewarm: { stream } })(host.api);

		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toEqual([undefined]);
		expect(stream).not.toHaveBeenCalled();
		expect(host.records).toHaveLength(0);
		expect(manager.getBranch().map((entry) => entry.id)).toEqual(ids);
	});

	it.each(["debug", "warn"] as const)(
		"reports a skipped projection source only at debug level (%s)",
		async (logLevel) => {
			const { manager, host, configPath } = await setup({ logLevel });
			append(manager, [
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
			]);
			const projection = manager.buildSessionProjection();
			const first = projection.entries[0];
			if (first === undefined) throw new Error("missing projected entry");
			const project = vi.spyOn(manager, "buildSessionProjection");
			onTestFinished(() => {
				project.mockRestore();
			});
			project.mockReturnValueOnce({
				...projection,
				entries: [
					...projection.entries,
					{ ...first, sourceEntry: { ...first.sourceEntry, id: "missing" } },
				],
			});
			createWiring({ configPath })(host.api);

			expect(
				await host.fire("agent_before_settle", { outcome: "completed" }),
			).toEqual([undefined]);

			expect(host.notifications).toEqual(
				logLevel === "debug"
					? [
							{
								type: "info",
								message:
									"pi-demand-compact: projection entries skipped for missing branch index: 1",
							},
						]
					: [],
			);
		},
	);

	it("submits one compaction with hot zone head, directory, details and usage", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 300 });
		const ids = prewarmEntries(manager);
		const stream = vi.fn(() => answer("p001 页文件怎么写"));
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
		const future = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);

		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(result?.entries).toHaveLength(1);
		const compaction = result?.entries?.[0];
		expect(compaction).toMatchObject({
			type: "compaction",
			firstKeptEntryId: future[0],
			details: {
				kind: "pi-demand-compact",
				version: 2,
			},
		});
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		expect(compaction.summary).toContain("## Pages");
		expect(compaction.summary).toContain("页文件怎么写");
		expect(compaction.usage).toEqual(USAGE_HELPER);
		expect(host.records).toEqual([]);
		expect(ids).toHaveLength(6);
	});

	it("substitutes the native threshold compaction with its own result", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 300 });
		const ids = prewarmEntries(manager);
		const stream = vi.fn(() => answer("p001 主题"));
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
		const future = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);

		const [result] = (await host.fire("session_before_compact", {
			reason: "threshold",
			preparation: { tokensBefore: 1500 },
			signal: new AbortController().signal,
		})) as [{ cancel?: boolean; compaction?: Record<string, unknown> }];

		expect(result?.cancel).toBeUndefined();
		expect(result?.compaction).toMatchObject({
			firstKeptEntryId: future[0],
			tokensBefore: 1500,
			details: { kind: "pi-demand-compact" },
		});
		expect(result?.compaction?.usage).toEqual(USAGE_HELPER);
		expect(host.records).toEqual([]);
		expect(ids).toHaveLength(6);
	});

	it.each([
		{ reason: "overflow" },
		{ reason: "threshold", willRetry: true },
		{ reason: "manual", customInstructions: "focus on remaining bugs" },
	])("preserves native retries and focused compaction: %o", async (event) => {
		const { manager, host, configPath } = await setup();
		append(manager, [
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
		]);
		const stream = vi.fn(() => answer("p001 x"));
		createWiring({ configPath, prewarm: { stream } })(host.api);
		expect(
			await host.fire("session_before_compact", {
				...event,
				signal: new AbortController().signal,
				preparation: { tokensBefore: 1500 },
			}),
		).toEqual([undefined]);
		expect(stream).not.toHaveBeenCalled();
	});

	it("closes auto when actual usage stays above the watermark after compaction", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 300 });
		prewarmEntries(manager);
		const stream = vi.fn(() => answer("p001 主题"));
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
		await appendSettledCompaction(host, manager);

		expect(
			await host.fire("agent_before_settle", { outcome: "completed" }),
		).toEqual([undefined]);
		expect(stream).toHaveBeenCalledTimes(1);
		expect(host.notifications).toContainEqual({
			type: "warning",
			message: expect.stringContaining(
				"context is still above the watermark after compaction",
			),
		});
	});

	it("skips and does not repeat when fixed context alone reaches the watermark", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			tokens: 1_500,
			hotZone: 150,
		});
		manager.appendMessage({
			role: "system",
			content: "",
			sections: { rules: "x".repeat(4_000) },
			timestamp: 1,
		} as never);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		const stream = vi.fn(() => answer("p001 x"));
		createWiring({ configPath, prewarm: { stream } })(host.api);

		for (let turn = 0; turn < 2; turn += 1)
			expect(await endTurn(host)).toEqual([undefined]);
		expect(stream).not.toHaveBeenCalled();
		expect(existsSync(pagesDir)).toBe(false);
		expect(host.notifications).toContainEqual({
			type: "warning",
			message: expect.stringContaining("fixed context reaches the watermark"),
		});
	});

	it.each(["manual", "threshold"])(
		"never requests a summary from the %s hook without a prewarm",
		async (reason) => {
			const stream = vi.fn(() => answer("p001 unexpected"));
			const { manager, host, configPath } = await setup({
				tokens: reason === "manual" ? 100 : 1500,
				stream,
			});
			prewarmEntries(manager);
			createWiring({ configPath })(host.api);
			const result = await host.fire("session_before_compact", {
				reason,
				preparation: { tokensBefore: host.usage.tokens },
				signal: new AbortController().signal,
			});
			expect(stream).not.toHaveBeenCalled();
			expect(result).toEqual([{ cancel: true }]);
		},
	);

	it("never launches from settle alone even above the watermark", async () => {
		const stream = vi.fn(() => answer("p001 unexpected"));
		const { manager, host, configPath } = await setup({ tokens: 1500, stream });
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		expect(
			await host.fire("agent_before_settle", { outcome: "completed" }),
		).toEqual([undefined]);
		expect(stream).not.toHaveBeenCalled();
	});

	it("context edits invalidate the result without granting another request", async () => {
		const stream = vi.fn(() => answer("p001 obsolete"));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			stream,
		});
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "id" },
			{ kind: "tool", tokens: 300, toolCallId: "id" },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		manager.appendContextEdit(ids[2] ?? "", {
			content: [{ type: "text", text: "changed" }],
		});
		host.usage.tokens = 900;
		await endTurn(host);
		host.usage.tokens = 1500;
		expect(await endTurn(host)).toEqual([undefined]);
		expect(stream).toHaveBeenCalledTimes(1);
		expect(existsSync(pagesDir)).toBe(false);
	});

	it("uses the ready artifact for manual compaction below the watermark without another request", async () => {
		const stream = vi.fn(() => answer("p001 ready"));
		const { host, manager, configPath } = await setup({
			tokens: 900,
			hotZone: 300,
			stream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		const [manual] = await host.fire("session_before_compact", {
			reason: "manual",
			preparation: { tokensBefore: 900 },
			signal: new AbortController().signal,
		});
		expect(manual).toMatchObject({
			compaction: {
				summary: expect.stringContaining("ready"),
				details: { kind: "pi-demand-compact" },
			},
		});
		expect(stream).toHaveBeenCalledTimes(1);
	});

	it("never prewarms when automatic takeover is off", async () => {
		const stream = vi.fn(() => answer("p001 unwanted"));
		const { host, manager, configPath } = await setup({
			tokens: 900,
			hotZone: 300,
			stream,
			compaction: { takeoverAuto: false },
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await endTurn(host);
		host.usage.tokens = 1400;
		expect(await endTurn(host)).toEqual([undefined]);
		expect(stream).not.toHaveBeenCalled();
	});

	it("avoids rebuilding long projections between prewarm and commit", async () => {
		const stream = vi.fn(() => answer("p001 ready"));
		const { host, manager, configPath } = await setup({
			tokens: 900,
			hotZone: 300,
			stream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		const build = vi.spyOn(manager, "buildSessionProjection");
		try {
			append(manager, [
				{ kind: "user", tokens: 10 },
				{ kind: "assistant", tokens: 10 },
			]);
			await endTurn(host);
			await host.fire("agent_before_settle", { outcome: "completed" });
			expect(build).not.toHaveBeenCalled();
			host.usage.tokens = 1100;
			await settleCompaction(host);
			expect(build).not.toHaveBeenCalled();
			expect(stream).toHaveBeenCalledTimes(1);
		} finally {
			build.mockRestore();
		}
	});

	it("inherits the previous summary and pages across cycles", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 300 });
		prewarmEntries(manager);
		const stream = vi
			.fn<PrewarmStream>()
			.mockReturnValueOnce(answer("p001 uuuu"))
			.mockReturnValueOnce(answer("p002 xxxx"));
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
		const first = await settleCompaction(host);
		manager.appendCompaction(
			first.summary,
			first.firstKeptEntryId,
			1500,
			first.details,
			true,
			first.usage,
		);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		const secondHost = hostOf(manager, { stream });
		createWiring({ configPath, prewarm: { stream } })(secondHost.api);
		await finishPrewarm(secondHost);
		const second = await settleCompaction(secondHost);
		expect(second.summary).toContain("uuuu");
		expect(second.summary).toContain("xxxx");
		expect(
			(second.details as { pages: { number: number }[] }).pages.map(
				(page) => page.number,
			),
		).toEqual([1, 2]);
	});
});
