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
	finishPrewarm,
	prewarmEntries,
	settleCompaction,
	startPrewarm,
	twoDirectoryAnswers,
	twoReadyPrewarms,
} from "./prewarm.ts";

describe("prewarm wiring", () => {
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

	it("waits for the refresh covering newly cold messages at settlement", async () => {
		let release = (): void => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const stream = vi
			.fn<PrewarmStream>()
			.mockReturnValueOnce(answer("p001 uuuu"))
			.mockReturnValueOnce(answer("p001 xxxx", gate));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			stream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		const [firstHot] = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		await startPrewarm(host);
		await host.fire("agent_end");

		const pending = settleCompaction(host);
		const waiting = host.progress.at(-1);
		const wroteEarly = existsSync(pagesDir);
		release();
		const draft = await pending;

		expect(waiting).toBe("Compact · Waiting for archive… · Esc to skip");
		expect(wroteEarly).toBe(false);
		expect(draft.firstKeptEntryId).toBe(firstHot);
		expect(draft.details).toMatchObject({ pages: [{ from: 1, to: 6 }] });
		expect(draft.summary).toContain(".md` xxxx");
		expect(draft.summary).not.toContain("t1-4-");
		expect(stream).toHaveBeenCalledTimes(2);
	});

	it("commits the pages retained across two completed prewarms", async () => {
		const { host, firstDir } = await twoReadyPrewarms();
		expect(host.progress).toEqual([
			"Compact · Preparing 1 page…",
			"Compact · 1 page ready · Preparing 1 page…",
		]);
		await host.fire("agent_start");
		await startPrewarm(host);
		expect(host.progress.at(-1)).toBe("Compact · 2 pages ready");

		const compaction = await settleCompaction(host);

		const { pages } = compaction.details as {
			pages: { number: number; path: string }[];
		};
		expect(pages.map((page) => page.number)).toEqual([1, 2]);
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
		expect(second).toContain(`## t5  user\n${"u".repeat(400)}`);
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

	it("fills only missing pages when an in-flight prewarm falls behind manual compaction", async () => {
		let release = (): void => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const stream = vi
			.fn<PrewarmStream>()
			.mockReturnValueOnce(answer("p001 uuuu", gate))
			.mockReturnValueOnce(answer("p002 xxxx"));
		const { manager, host, configPath } = await setup({
			hotZone: 300,
			minPageTokens: 400,
			stream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await startPrewarm(host);
		const [firstHot] = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		const pending = host.fire("session_before_compact", {
			reason: "manual",
			preparation: { tokensBefore: 1_500 },
			signal: new AbortController().signal,
		});
		release();

		expect(await pending).toMatchObject([
			{
				compaction: {
					firstKeptEntryId: firstHot,
					details: {
						pages: [
							{ from: 1, to: 4 },
							{ from: 5, to: 6 },
						],
					},
				},
			},
		]);
		expect(stream).toHaveBeenCalledTimes(2);
		const messages = stream.mock.calls[1]?.[1].messages;
		expect(messages?.at(-1)).toMatchObject({
			content: expect.stringContaining("\np002  t5-6  "),
		});
		expect(messages?.at(-1)).not.toMatchObject({
			content: expect.stringContaining("\np001  "),
		});
	});

	it("does not compact past a ready prewarm when new text moves into the cold zone", async () => {
		const { manager, host, pagesDir } = await twoReadyPrewarms();
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);

		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toEqual([undefined]);
		expect(existsSync(pagesDir)).toBe(false);
		expect(host.notifications).toEqual([
			{
				type: "warning",
				message:
					"pi-demand-compact: archive does not cover all cold messages; skipped compaction",
			},
		]);
	});

	it.each(["warn", "silent"] as const)(
		"reports a failed background prewarm once and writes nothing",
		async (logLevel) => {
			const stream = (() => {
				throw new Error("model exploded");
			}) as unknown as PrewarmStream;
			const { manager, host, configPath, pagesDir } = await setup({
				prewarm: { retries: 0 },
				logLevel,
				stream,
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
								message: "pi-demand-compact: prewarm failed: model exploded",
							},
						]
					: [];
			await vi.waitFor(() => expect(host.notifications).toEqual(expected));

			const result = await host.fire("agent_before_settle", {
				outcome: "completed",
			});

			expect(result).toEqual([undefined]);
			expect(host.notifications).toEqual(expected);
			expect(manager.getBranch().map((entry) => entry.id)).toEqual(before);
			expect(existsSync(pagesDir)).toBe(false);
		},
	);

	it("does not carry a queued ready notice into a new session", async () => {
		const { manager, host, configPath } = await setup({
			stream: twoDirectoryAnswers(),
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);

		await host.fire("session_start");
		await startPrewarm(host);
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
