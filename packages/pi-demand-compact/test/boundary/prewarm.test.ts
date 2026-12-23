import { existsSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { AgentBeforeSettleEventResult } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import type { PrewarmStream } from "../../src/prewarm/index.ts";
import { append, setup, USAGE } from "./host.ts";
import {
	answer,
	appendSettledCompaction,
	endTurn,
	finishPrewarm,
	prewarmEntries,
	settleCompaction,
	startPrewarm,
	twoDirectoryAnswers,
} from "./prewarm.ts";

describe("prewarm wiring", () => {
	it("does not project the entire session before the prewarm window", async () => {
		const { manager, host, configPath } = await setup({ tokens: 100 });
		const project = vi.spyOn(manager, "buildSessionProjection");
		createWiring({ configPath })(host.api);
		await endTurn(host);
		await host.fire("agent_before_settle", { outcome: "completed" });
		expect(project).not.toHaveBeenCalled();
		project.mockRestore();
	});

	it("invalidates prepared pages when Pi replaces a cold message", async () => {
		const stream = vi.fn(() => answer("p001 Edited"));
		const { manager, host, configPath } = await setup({ stream });
		const ids = prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		manager.appendContextEdit(ids[0] ?? "", {
			content: [{ type: "text", text: "Replacement" }],
		});
		const result = await settleCompaction(host);
		const { pages } = result.details as { pages: { path: string }[] };
		const content = await readFile(pages[0]?.path ?? "", "utf8");
		expect(content).toContain("Replacement");
		expect(content).not.toContain("u".repeat(400));
		expect(stream).toHaveBeenCalledTimes(1);
	});
	it("does not request hints for hot tools or refresh when only the hot zone changes", async () => {
		const { manager, host, pagesDir, configPath } = await setup({
			hotZone: 300,
			tools: { maxOutputTokens: 100 },
		});
		append(manager, [
			{ kind: "user", tokens: 20 },
			{ kind: "assistant", tokens: 0, toolCall: "first" },
			{ kind: "tool", tokens: 130, toolCallId: "first" },
			{ kind: "user", tokens: 20 },
			{ kind: "assistant", tokens: 20 },
		]);
		const stream = vi.fn(
			twoDirectoryAnswers("p001 初次运行\no1 测试输出\ngoal: 查明原因"),
		);
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
		expect(
			String(stream.mock.calls[0]?.[1].messages.at(-1)?.content),
		).toContain("Tools:\no1 ");
		append(manager, [
			{ kind: "assistant", tokens: 0, toolCall: "second" },
			{ kind: "tool", tokens: 130, toolCallId: "second" },
			{ kind: "assistant", tokens: 10 },
		]);
		await startPrewarm(host);
		expect(stream).toHaveBeenCalledTimes(1);
		expect(existsSync(pagesDir)).toBe(false);
		const compaction = await settleCompaction(host);
		expect(compaction.summary).toContain("查明原因");
		const { pages, toolFiles } = compaction.details as {
			pages: { path: string }[];
			toolFiles: string[];
		};
		expect(await readFile(pages[0]?.path ?? "", "utf8")).toContain("测试输出");
		expect(toolFiles).toHaveLength(1);
	});

	it("indexes every cold page and keeps tool files from a single prewarm", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 120,
			minPageTokens: 10,
			tools: { maxOutputTokens: 100 },
			index: { budgetTokens: 1 },
		});
		append(manager, [
			{ kind: "user", tokens: 20 },
			{ kind: "assistant", tokens: 0, toolCall: "first" },
			{ kind: "tool", tokens: 130, toolCallId: "first" },
			{ kind: "user", tokens: 60 },
			{ kind: "assistant", tokens: 60 },
			{ kind: "user", tokens: 60 },
			{ kind: "assistant", tokens: 60 },
		]);
		const stream = vi.fn<PrewarmStream>(() =>
			answer("o1 命令输出\np001 找出报错\np002 修复验证"),
		);
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
		const prompt = String(stream.mock.calls[0]?.[1].messages.at(-1)?.content);
		expect(prompt).toContain("p001  t1-3");
		expect(prompt).toContain("p002  t4-5");
		expect(prompt).toContain("Tools:\no1 ");
		append(manager, [
			{ kind: "user", tokens: 60 },
			{ kind: "assistant", tokens: 60 },
		]);
		await startPrewarm(host);
		expect(stream).toHaveBeenCalledTimes(1);
		expect(existsSync(pagesDir)).toBe(false);
		const { details } = await settleCompaction(host);
		const { pages, indexRef, toolFiles } = details as {
			pages: { path: string }[];
			indexRef: string;
			toolFiles: string[];
		};
		const index = await readFile(indexRef, "utf8");
		expect(index).toContain("找出报错");
		expect(index).toContain("修复验证");
		expect(pages).toHaveLength(2);
		for (const { path } of pages)
			expect(index.split(basename(path))).toHaveLength(2);
		expect(toolFiles).toHaveLength(1);
		expect(existsSync(join(indexRef, "..", "..", toolFiles[0] ?? ""))).toBe(
			true,
		);
	});

	it.each(["warn", "debug", "silent"] as const)(
		"reports zero hits and budget loss without logging model text at %s",
		async (logLevel) => {
			const { manager, host, configPath } = await setup({
				hotZone: 300,
				logLevel,
			});
			prewarmEntries(manager);
			createWiring({
				configPath,
				prewarm: {
					stream: () => answer(`goal: PRIVATE_TEXT${"长".repeat(1100)}`),
				},
			})(host.api);
			await finishPrewarm(host);
			expect(host.notifications).toEqual([]);
			await host.fire("agent_settled");
			const { notifications } = host;
			expect(JSON.stringify(notifications)).not.toContain("PRIVATE_TEXT");
			expect(notifications.filter((x) => x.type === "warning")).toHaveLength(
				logLevel === "silent" ? 0 : 1,
			);
			expect(notifications.filter((x) => x.type === "info")).toHaveLength(
				logLevel === "debug" ? 1 : 0,
			);
			if (logLevel !== "silent")
				expect(notifications[0]?.message).toContain("page hints 0/1");
			if (logLevel === "debug") {
				expect(notifications[1]?.message).toContain(
					"stop reason: stop, text: yes, memory fields: 1",
				);
				expect(notifications[1]?.message).toContain(
					"memory facts over budget: 1",
				);
				expect(notifications[1]?.message).toContain(
					"tokens in/out 1/1, cache read/write 0/0",
				);
			}
		},
	);

	it("uses the last confirmed file change when the model omits progress", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 120 });
		append(manager, [{ kind: "user", tokens: 10 }]);
		for (const [id, name] of [
			["a", "write"],
			["b", "edit"],
			["c", "read"],
		] as const) {
			append(manager, [
				{
					kind: "assistant",
					tokens: 0,
					toolCallInput: {
						id,
						name,
						arguments: { path: `src/${id}.ts`, content: "PRIVATE_TEXT" },
					},
				},
				{ kind: "tool", toolName: name, toolCallId: id, tokens: 20 },
			]);
		}
		append(manager, [
			{
				kind: "assistant",
				tokens: 0,
				toolCallInput: {
					id: "b",
					name: "edit",
					arguments: { path: "src/failed.ts" },
				},
			},
			{
				kind: "tool",
				toolName: "edit",
				toolCallId: "b",
				tokens: 20,
				isError: true,
			},
			{ kind: "user", tokens: 60 },
			{ kind: "assistant", tokens: 60 },
		]);
		createWiring({
			configPath,
			prewarm: { stream: () => answer("p001 改动\nnext: 跑测试") },
		})(host.api);
		await finishPrewarm(host);
		const { details } = await settleCompaction(host);
		const { memory } = details as { memory: string };
		expect(memory).toContain("next: 跑测试");
		expect(memory).toContain("progress: edit succeeded: src/b.ts");
		expect(memory).not.toMatch(/PRIVATE_TEXT|failed\.ts|src\/[ac]\.ts/);
	});

	it("keeps parallel tool results in the same cold page as their calls", async () => {
		const { manager, host, configPath } = await setup({
			hotZone: 200,
			minPageTokens: 1,
		});
		append(manager, [
			{ kind: "user", tokens: 10 },
			{ kind: "assistant", tokens: 0, toolCall: ["first", "second"] },
			{ kind: "tool", tokens: 10, toolCallId: "first" },
			{ kind: "tool", tokens: 10, toolCallId: "second" },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		let instruction: unknown;
		const stream: PrewarmStream = (_model, context) => {
			const tail = context.messages.at(-1);
			if (tail?.role === "user") instruction = tail.content;
			return answer("p001 工具输出");
		};
		createWiring({ configPath, prewarm: { stream } })(host.api);

		await startPrewarm(host);

		expect(instruction).toContain("\np001  t1-4  ");
	});

	it("waits at the boundary and commits the prewarmed directory", async () => {
		const topic = "uuuu";
		const { manager, host, configPath, pagesDir } = await setup({
			stream: () => answer(`p001 ${topic}`),
		});
		const ids = prewarmEntries(manager);
		createWiring({ configPath })(host.api);

		await startPrewarm(host);
		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		const compaction = result?.entries?.find(
			(entry) => entry.type === "compaction",
		);
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		expect(compaction.firstKeptEntryId).toBe(ids[2]);
		const details = compaction.details as { pages: { path: string }[] };
		const page = details.pages[0];
		if (!page) throw new Error("missing archived page");
		const path = page.path.replaceAll("\\", "/");
		expect(details).toMatchObject({
			kind: "pi-demand-compact",
			version: 2,
			pages: [
				expect.objectContaining({ number: 1, from: 1, to: 2, path: page.path }),
			],
			groups: [{ number: 1, topic, path }],
		});
		expect(compaction.summary).toContain(topic);
		expect(compaction.summary).toContain(path);
		expect(path.startsWith(`${pagesDir.replaceAll("\\", "/")}/`)).toBe(true);
		expect(await readFile(path, "utf8")).toContain("## t1  user");
		expect(compaction.usage).toEqual(USAGE);
	});

	it("reuses the ready artifact and writes its page once at settle", async () => {
		let calls = 0;
		const stream = (() => {
			calls += 1;
			return answer("p001 实现落地：页文件怎么写");
		}) as unknown as PrewarmStream;
		const { manager, host, configPath, pagesDir } = await setup({ stream });
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);

		const session = manager.getSessionId().slice(0, 8);
		await startPrewarm(host);
		await startPrewarm(host);
		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(calls).toBe(1);
		expect(result?.entries?.some((entry) => entry.type === "compaction")).toBe(
			true,
		);
		const leaf = manager.getLeafId() ?? "";
		const files = await readdir(join(pagesDir, session, leaf));
		expect(files.filter((name) => name.endsWith(".md"))).toHaveLength(1);
	});

	it("reads the branch once when turn_end builds a prewarm", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 300 });
		prewarmEntries(manager);
		const stream = vi.fn(twoDirectoryAnswers());
		createWiring({ configPath, prewarm: { stream } })(host.api);
		const getBranch = vi.spyOn(manager, "getBranch");
		onTestFinished(() => {
			getBranch.mockRestore();
		});

		await finishPrewarm(host);

		expect(stream).toHaveBeenCalledTimes(1);
		expect(getBranch).toHaveBeenCalledTimes(1);
	});

	it("keeps the frozen cut and newly added messages when settlement needs no refresh", async () => {
		const stream = vi
			.fn<PrewarmStream>()
			.mockReturnValueOnce(answer("p001 uuuu"))
			.mockReturnValue(answer("p001 xxxx"));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			stream,
		});
		const ids = prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		await startPrewarm(host);
		await host.fire("agent_end");

		const draft = await settleCompaction(host);

		expect(draft.firstKeptEntryId).toBe(ids[4]);
		expect(draft.details).toMatchObject({ pages: [{ from: 1, to: 4 }] });
		expect(draft.summary).toContain(".md` uuuu");
		expect(draft.summary).not.toContain("xxxx");
		expect(stream).toHaveBeenCalledTimes(1);
		expect(host.progress.some((line) => line.includes("Waiting"))).toBe(false);
		expect(existsSync(pagesDir)).toBe(true);
	});

	it.each([1, 8192])(
		"keeps user requests when a later cold batch has no user or usable handoff (index budget: %i)",
		async (budgetTokens) => {
			const { manager, host, configPath } = await setup({
				hotZone: 200,
				minPageTokens: 100,
				index: { budgetTokens },
			});
			const stream = vi.fn(twoDirectoryAnswers("p001 初始任务\np002 补充", ""));
			createWiring({ configPath, prewarm: { stream } })(host.api);
			for (const content of ["改用真实模型", "另外检查提示"]) {
				manager.appendMessage({ role: "user", content, timestamp: 1 });
				append(manager, [{ kind: "assistant", tokens: 150 }]);
			}
			append(manager, [{ kind: "assistant", tokens: 150 }]);
			await finishPrewarm(host);
			append(manager, [{ kind: "assistant", tokens: 150 }]);
			await startPrewarm(host);

			const compaction = await settleCompaction(host);
			expect(stream).toHaveBeenCalledTimes(1);
			expect(compaction.summary).toContain(
				"request excerpt: p001: 改用真实模型\n- request excerpt: p002: 另外检查提示",
			);
		},
	);

	it("commits all pages from a single prewarm request with one usage", async () => {
		const stream = vi.fn(() => answer("p001 uuuu\np002 xxxx"));
		const { manager, host, configPath } = await setup({
			hotZone: 300,
			minPageTokens: 100,
			stream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		expect(stream).toHaveBeenCalledTimes(1);
		expect(host.progress).toContain("Compact · Preparing 2 pages…");

		const compaction = await settleCompaction(host);
		expect(compaction.usage).toMatchObject({
			input: 1,
			output: 1,
			totalTokens: 2,
		});

		const { pages } = compaction.details as {
			pages: { number: number; path: string }[];
		};
		expect(pages.map((page) => page.number)).toEqual([1, 2]);
		const firstDir = dirname(pages[0]?.path ?? "");
		expect(compaction.summary).toContain(
			`Base: \`${firstDir.replaceAll("\\", "/")}/\``,
		);
		expect(compaction.summary).not.toContain("p001–p002");
		expect(compaction.summary).toContain(".md` uuuu");
		expect(compaction.summary).toContain(".md` xxxx");
		for (const { path } of pages) {
			expect(dirname(path)).toBe(firstDir);
			expect(compaction.summary).toContain(basename(path));
		}
		const [first, second] = await Promise.all(
			pages.map(({ path }) => readFile(path, "utf8")),
		);
		expect(first).toContain(`## t1  user\n${"u".repeat(400)}`);
		expect(second).toContain(`## t3  user\n${"u".repeat(400)}`);
	});

	it("does not submit an already committed page again on the next prewarm", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 300 });
		prewarmEntries(manager);
		createWiring({
			configPath,
			prewarm: { stream: twoDirectoryAnswers() },
		})(host.api);

		await finishPrewarm(host);
		const first = await appendSettledCompaction(host, manager);
		const { pages } = first.details as { pages: { path: string }[] };
		const firstPage = pages[0]?.path;
		if (firstPage === undefined) throw new Error("missing first page");
		await rm(firstPage);

		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		await finishPrewarm(host);
		const second = await settleCompaction(host);

		expect(second.summary).toContain(".md` xxxx");
		expect(existsSync(firstPage)).toBe(false);
	});

	it("accepts a gap between the last cold message and the hot zone caused by compaction", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 300 });
		prewarmEntries(manager);
		createWiring({ configPath, prewarm: { stream: twoDirectoryAnswers() } })(
			host.api,
		);
		await finishPrewarm(host);
		await appendSettledCompaction(host, manager);

		// t5、t6 进入冷区；t7 是上一次压缩记录，不需要归档。
		const [firstHot] = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		await finishPrewarm(host);
		const second = await settleCompaction(host);

		expect(second.firstKeptEntryId).toBe(firstHot);
		expect(second.details).toMatchObject({
			pages: [
				{ from: 1, to: 4 },
				{ from: 5, to: 6 },
			],
		});
	});

	it("does not fill pages or refresh when manual compaction waits for an in-flight prewarm", async () => {
		let release = (): void => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const stream = vi
			.fn<PrewarmStream>()
			.mockReturnValueOnce(answer("p001 uuuu", gate))
			.mockReturnValue(answer("p002 xxxx"));
		const { manager, host, configPath } = await setup({
			hotZone: 300,
			minPageTokens: 400,
			stream,
		});
		const ids = prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await startPrewarm(host);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		const pending = host.fire("session_before_compact", {
			reason: "manual",
			preparation: { tokensBefore: 1_500 },
			signal: new AbortController().signal,
		});
		release();

		const [result] = (await pending) as [
			{ compaction?: { firstKeptEntryId: string; details: unknown } },
		];
		expect(result?.compaction).toMatchObject({
			firstKeptEntryId: ids[4],
			details: { pages: [{ from: 1, to: 4 }] },
		});
		if (result?.compaction === undefined) throw new Error("missing compaction");
		expect(
			(result.compaction.details as { pages: unknown[] }).pages,
		).toHaveLength(1);
		expect(stream).toHaveBeenCalledTimes(1);
	});

	it("keeps newly added messages in context without advancing the frozen boundary", async () => {
		const stream = vi.fn(() => answer("p001 uuuu"));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			stream,
		});
		const ids = prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);

		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toMatchObject([
			{
				entries: [
					{
						type: "compaction",
						firstKeptEntryId: ids[4],
						details: { pages: [{ from: 1, to: 4 }] },
					},
				],
			},
		]);
		expect(stream).toHaveBeenCalledTimes(1);
		expect(existsSync(pagesDir)).toBe(true);
		expect(host.notifications).toEqual([]);
	});

	it.each(["warn", "silent"] as const)(
		"reports a failed background prewarm once and preserves cold text locally",
		async (logLevel) => {
			const stream = vi.fn(() => {
				throw new Error("429 rate limit");
			});
			const { manager, host, configPath, pagesDir } = await setup({
				prewarm: { retries: 3, backoffMs: 0 },
				logLevel,
				stream: stream as unknown as PrewarmStream,
			});
			prewarmEntries(manager);
			const before = manager.getBranch().map((entry) => entry.id);
			createWiring({ configPath })(host.api);

			await startPrewarm(host);
			const expected =
				logLevel === "warn"
					? [
							{
								type: "warning",
								message: "pi-demand-compact: prewarm failed: 429 rate limit",
							},
						]
					: [];
			await host.fire("agent_settled");
			expect(host.notifications).toEqual(expected);

			const result = await host.fire("agent_before_settle", {
				outcome: "completed",
			});

			expect(result).toMatchObject([
				{
					entries: [
						{
							type: "compaction",
							usage: undefined,
							details: { pages: [{ from: 1, to: 2 }] },
						},
					],
				},
			]);
			expect(stream).toHaveBeenCalledTimes(1);
			expect(host.notifications).toEqual(expected);
			expect(manager.getBranch().map((entry) => entry.id)).toEqual(before);
			expect(existsSync(pagesDir)).toBe(true);
		},
	);

	it("does not carry queued diagnostics or a ready notice into a new session", async () => {
		const { manager, host, configPath } = await setup({
			logLevel: "debug",
			stream: twoDirectoryAnswers(),
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);

		await host.fire("session_start");
		await startPrewarm(host);
		expect(host.notifications).toEqual([]);
		expect(host.progress).toEqual([
			"Compact · Preparing 1 page…",
			"Compact · Preparing 1 page…",
		]);
	});

	it("shows ready before a draft and reports the archive only after Pi saves it", async () => {
		let release = (): void => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const stream = () => answer("p001 实现落地：页文件怎么写", gate);
		const { manager, host, configPath } = await setup({ stream });
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);

		await startPrewarm(host);
		await startPrewarm(host);
		expect(host.progress).toEqual(["Compact · Preparing 1 page…"]);

		release();
		await new Promise((resolve) => setImmediate(resolve));
		expect(host.progress).toHaveLength(1);
		await startPrewarm(host);
		await startPrewarm(host);
		expect(host.progress).toEqual([
			"Compact · Preparing 1 page…",
			"Compact · 1 page ready",
		]);
		await host.fire("agent_end");
		const draft = await settleCompaction(host);
		expect(host.progress).toHaveLength(2);

		manager.appendCompaction(
			draft.summary,
			draft.firstKeptEntryId,
			1_500,
			draft.details,
			true,
		);
		await host.fire("agent_settled", { aborted: false });
		expect(host.progress.at(-1)).toBe("Compact · Compacted · 1 page total");
		await host.fire("agent_start");
		await host.fire("agent_end");
		await host.fire("agent_settled", { aborted: false });
		expect(host.progress).toHaveLength(3);
		expect(host.notifications).toEqual([]);
	});
});
