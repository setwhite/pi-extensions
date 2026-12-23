import { join } from "node:path";
import type { AgentBeforeSettleEventResult } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import { append, hostOf, prepared, setup, USAGE } from "./host.ts";

describe("agent_before_settle", () => {
	it("changes nothing below the watermark", async () => {
		const { manager, host, configPath } = await setup({ tokens: 100 });
		const ids = append(manager, [
			{ kind: "user", tokens: 20 },
			{ kind: "assistant", tokens: 20 },
		]);
		let preparedCalls = 0;
		createWiring({
			configPath,
			prepared: () => {
				preparedCalls += 1;
				return undefined;
			},
		})(host.api);

		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toEqual([undefined]);
		expect(preparedCalls).toBe(0);
		expect(host.records).toHaveLength(0);
		expect(manager.getBranch().map((entry) => entry.id)).toEqual(ids);
	});

	it.each(["debug", "warn"] as const)(
		"reports a skipped projection source only at debug level (%s)",
		async (logLevel) => {
			const { manager, host, configPath, pagesDir } = await setup({ logLevel });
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
			createWiring({ configPath, prepared: () => prepared(pagesDir) })(
				host.api,
			);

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

	it("submits one compaction with the hot-zone head, directory, details and usage", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(result?.entries).toHaveLength(1);
		const compaction = result?.entries?.[0];
		expect(compaction).toMatchObject({
			type: "compaction",
			firstKeptEntryId: ids[2],
			details: {
				kind: "pi-demand-compact",
				version: 2,
			},
		});
		expect(compaction?.type).toBe("compaction");
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		expect(compaction.summary.startsWith("## Pages")).toBe(true);
		expect(compaction.summary).toContain("页文件怎么写");
		expect(compaction.usage).toEqual(USAGE);
		expect(host.records).toEqual([]);
	});

	it.each(["pi-demand-compact", "pi-download-more-ram"])(
		"inherits the previous summary from %s",
		async (kind) => {
			const { manager, host, configPath, pagesDir } = await setup();
			const ids = append(manager, [
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
			]);
			manager.appendCompaction(
				"## Pages\n- 旧主题\n  When checking 旧, read `/old.md`",
				ids[2] ?? "",
				1_000,
				{
					kind,
					version: 1,
					pages: [],
					groups: [
						{
							from: 1,
							to: 1,
							topic: "旧主题",
							pointers: [{ when: "旧", path: "/old.md" }],
						},
					],
				},
				true,
				USAGE,
			);
			append(manager, [
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
			]);
			createWiring({ configPath, prepared: () => prepared(pagesDir) })(
				host.api,
			);

			const [result] = (await host.fire("agent_before_settle", {
				outcome: "completed",
			})) as [AgentBeforeSettleEventResult];

			const compaction = result?.entries?.[0];
			if (compaction?.type !== "compaction")
				throw new Error("missing compaction");
			expect(
				compaction.summary.startsWith(
					"## Pages\n- 旧主题\n  When checking 旧, read `/old.md`",
				),
			).toBe(true);
			expect(compaction.summary.match(/^## Pages$/gm)).toHaveLength(1);
		},
	);

	it("carries previous pages forward in details.pages", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		const firstArtifact = prepared(pagesDir, {
			pages: [
				{
					number: 1,
					from: 1,
					to: 2,
					task: "第一页",
					path: join(pagesDir, "p001-t1-2-abcd1234.md"),
				},
			],
		});
		createWiring({ configPath, prepared: () => firstArtifact })(host.api);

		const [first] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];
		const compaction = first?.entries?.find(
			(entry) => entry.type === "compaction",
		);
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		manager.appendCompaction(
			compaction.summary,
			compaction.firstKeptEntryId,
			1_000,
			compaction.details,
			true,
			compaction.usage,
		);

		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		const secondArtifact = prepared(pagesDir, {
			pages: [
				{
					number: 2,
					from: 5,
					to: 6,
					task: "第二页",
					path: join(pagesDir, "p002-t5-6-efab5678.md"),
				},
			],
		});
		const secondHost = hostOf(manager);
		createWiring({
			configPath,
			prepared: () => secondArtifact,
		})(secondHost.api);
		const [second] = (await secondHost.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];
		const next = second?.entries?.find((entry) => entry.type === "compaction");
		if (next?.type !== "compaction")
			throw new Error("missing second compaction");
		expect(
			(next.details as { pages: { number: number }[] }).pages.map(
				(page) => page.number,
			),
		).toEqual([1, 2]);
		expect(ids).toHaveLength(4);
	});

	it("skips when no prewarmed directory is ready", async () => {
		const { manager, host, configPath } = await setup();
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => undefined })(host.api);

		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toEqual([undefined]);
	});
});

describe("session_before_compact", () => {
	it.each([
		{ reason: "overflow" },
		{ reason: "threshold", willRetry: true },
		{ reason: "manual", customInstructions: "focus on remaining bugs" },
	])("preserves native retries and focused compaction: %o", async (event) => {
		const { manager, host, configPath, pagesDir } = await setup();
		append(manager, [
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
		]);
		const supply = vi.fn(() => prepared(pagesDir));
		createWiring({ configPath, prepared: supply })(host.api);
		expect(
			await host.fire("session_before_compact", {
				...event,
				signal: new AbortController().signal,
				preparation: { tokensBefore: 1500 },
			}),
		).toEqual([undefined]);
		expect(supply).not.toHaveBeenCalled();
	});
	it("substitutes the native threshold compaction with its own result", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("session_before_compact", {
			reason: "threshold",
			preparation: { tokensBefore: 800 },
			signal: new AbortController().signal,
		})) as [{ cancel?: boolean; compaction?: Record<string, unknown> }];

		expect(result?.cancel).toBeUndefined();
		expect(result?.compaction).toMatchObject({
			firstKeptEntryId: ids[2],
			tokensBefore: 800,
			details: { kind: "pi-demand-compact" },
		});
		expect(result?.compaction?.usage).toEqual(USAGE);
		expect(host.records).toEqual([]);
	});

	it("takes over manual compaction even below the watermark", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			tokens: 100,
		});
		const ids = append(manager, [
			{ kind: "user", tokens: 10 },
			{ kind: "assistant", tokens: 10 },
			{ kind: "user", tokens: 10 },
			{ kind: "assistant", tokens: 10 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("session_before_compact", {
			reason: "manual",
			preparation: { tokensBefore: 100 },
			signal: new AbortController().signal,
		})) as [{ cancel?: boolean; compaction?: Record<string, unknown> }];

		expect(result?.cancel).toBeUndefined();
		expect(result?.compaction).toMatchObject({
			firstKeptEntryId: ids[2],
		});
	});
});
