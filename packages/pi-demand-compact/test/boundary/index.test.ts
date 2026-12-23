import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
	type AgentBeforeSettleEventResult,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import type { PrewarmStream } from "../../src/prewarm/index.ts";
import { append, hostOf, setup } from "./host.ts";
import {
	answer,
	appendSettledCompaction,
	finishPrewarm,
	prewarmEntries,
	settleCompaction,
	startPrewarm,
	twoDirectoryAnswers,
} from "./prewarm.ts";

describe("prewarm wiring", () => {
	it("indexes all cold entries archived by a single prewarm", async () => {
		const stream = vi.fn(() => answer("p001 uuuu"));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 200,
			minPageTokens: 16_384,
			index: { budgetTokens: 20 },
			stream,
		});
		prewarmEntries(manager);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		const draft = await settleCompaction(host);
		expect(stream).toHaveBeenCalledTimes(1);
		const { pages, indexRef } = draft.details as {
			pages: { path: string }[];
			indexRef: string;
		};
		expect(pages).toHaveLength(1);
		const path = pages[0]?.path ?? "";
		expect(path).toContain("p001-t1-6-");
		const index = await readFile(indexRef, "utf8");
		expect(index).toContain(path.replaceAll("\\", "/"));
		expect(index).not.toContain("t1-4-");
		const entries = (await readFile(path, "utf8")).match(/^## t\d+/gm);
		expect(entries).toEqual([
			"## t1",
			"## t2",
			"## t3",
			"## t4",
			"## t5",
			"## t6",
		]);
		expect(
			(await readdir(pagesDir, { recursive: true })).filter((name) =>
				name.endsWith(".md"),
			),
		).toHaveLength(2);
	});

	it("replaces the handoff after reopen but keeps every committed directory entry", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 300 });
		prewarmEntries(manager);
		createWiring({
			configPath,
			prewarm: {
				stream: () => answer("goal: First task\nnext: First step\np001 uuuu"),
			},
		})(host.api);
		await finishPrewarm(host);
		const first = await appendSettledCompaction(host, manager);
		expect(first.summary).toContain("next: First step");
		const file = manager.getSessionFile();
		if (!file) throw new Error("missing session");
		const reopened = SessionManager.open(file);
		append(reopened, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		const nextHost = hostOf(reopened, {
			stream: () =>
				answer("goal: Second task\nprogress: First step done\np002 xxxx"),
		});
		createWiring({ configPath })(nextHost.api);
		await finishPrewarm(nextHost);
		const next = await settleCompaction(nextHost);
		expect(next.summary.match(/^## Working state/gm)).toHaveLength(1);
		expect(next.summary).toContain("goal: Second task");
		expect(next.summary).not.toContain("goal: First task");
		expect(next.summary).toContain(".md` uuuu");
		expect(next.summary).toContain(".md` xxxx");
	});

	it("falls back to local pages without another model request when the index target is occupied", async () => {
		const stream = vi.fn(
			twoDirectoryAnswers("p001 one\np002 two", "p003 uuuu\np004 xxxx"),
		);
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			minPageTokens: 1,
			index: { budgetTokens: 20 },
			stream,
		});
		prewarmEntries(manager);
		const leaf = manager.getLeafId() ?? "";
		const indexDir = join(
			pagesDir,
			manager.getSessionId().slice(0, 8),
			leaf.slice(0, 8),
		);
		const indexPath = join(indexDir, "index-001.md");
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		expect(stream).toHaveBeenCalledTimes(1);
		await mkdir(indexDir, { recursive: true });
		await writeFile(indexPath, "foreign index", "utf8");

		const first = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(first).toEqual([undefined]);
		expect(host.notifications).toMatchObject([{ type: "error" }]);
		expect(await readFile(indexPath, "utf8")).toBe("foreign index");
		const kept = (await readdir(indexDir)).filter((name) =>
			/^p\d+-/.test(name),
		);
		expect(kept.sort().map((name) => name.slice(0, 4))).toEqual([
			"p001",
			"p002",
		]);

		const compaction = await settleCompaction(host);
		expect(stream).toHaveBeenCalledTimes(1);

		const { indexRef, pages } = compaction.details as {
			indexRef: string;
			pages: { from: number; to: number; path: string }[];
		};
		expect(basename(indexRef)).toBe("index-002.md");
		expect(pages.map((page) => [page.from, page.to])).toEqual([
			[1, 2],
			[3, 4],
		]);
		const index = await readFile(indexRef, "utf8");
		for (const page of pages) expect(index).toContain(basename(page.path));
		expect(await readFile(indexPath, "utf8")).toBe("foreign index");
	});

	it("writes one index containing every page row from a single prewarm", async () => {
		const stream = vi.fn(() => answer("p001 uuuu\np002 xxxx"));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			minPageTokens: 150,
			index: { budgetTokens: 20 },
			stream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		const compaction = await settleCompaction(host);
		expect(stream).toHaveBeenCalledTimes(1);

		const { indexRef } = compaction.details as { indexRef: string };
		expect(basename(indexRef)).toBe("index-001.md");
		expect(compaction.summary).toContain(indexRef.replaceAll("\\", "/"));
		const index = await readFile(indexRef, "utf8");
		const { pages } = compaction.details as { pages: { path: string }[] };
		expect(index.trimEnd().split("\n")).toEqual([
			`- \`${pages[0]?.path.replaceAll("\\", "/")}\` uuuu`,
			`- \`${pages[1]?.path.replaceAll("\\", "/")}\` xxxx`,
		]);
		const files = await readdir(pagesDir, { recursive: true });
		expect(
			files
				.map((path) => basename(path))
				.filter((name) => name.startsWith("index-")),
		).toEqual(["index-001.md"]);
	});

	it.each(["pending", "committed"] as const)(
		"preserves the native summary when a %s index stays unrefreshed or moves next cycle",
		async (state) => {
			const stream = vi.fn(twoDirectoryAnswers());
			const { manager, host, configPath } = await setup({
				hotZone: 300,
				minPageTokens: 600,
				index: { budgetTokens: 20 },
				stream,
			});
			const nativeSummary = "Native compaction summary\n\n- Keep this finding.";
			const firstKept = prewarmEntries(manager)[2];
			if (firstKept === undefined) throw new Error("missing first kept entry");
			manager.appendCompaction(nativeSummary, firstKept, 1_500);
			const turns = [
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
			] as const;
			append(manager, turns);
			createWiring({ configPath })(host.api);

			await finishPrewarm(host);
			if (state === "committed") {
				const first = await appendSettledCompaction(host, manager);
				expect(first.summary).toContain("index-001.md");
				expect(first.summary.slice(0, nativeSummary.length)).toBe(
					nativeSummary,
				);
			}
			append(manager, turns);
			if (state === "committed") await finishPrewarm(host);
			else await startPrewarm(host);
			const second = await settleCompaction(host);

			const { indexRef } = second.details as { indexRef: string };
			if (state === "pending") {
				expect(stream).toHaveBeenCalledTimes(1);
				expect(basename(indexRef)).toBe("index-001.md");
				const index = await readFile(indexRef, "utf8");
				expect(index).toContain("uuuu");
				expect(index).not.toContain("xxxx");
			} else {
				expect(stream).toHaveBeenCalledTimes(2);
				expect(basename(indexRef)).toBe("index-002.md");
				expect(second.summary).toContain(indexRef.replaceAll("\\", "/"));
				const index = await readFile(indexRef, "utf8");
				expect(index.trimEnd().split("\n")).toEqual([
					expect.stringMatching(/^- `.+\.md` uuuu$/),
					expect.stringMatching(/^- `.+\.md` xxxx$/),
				]);
			}
			expect(second.summary.slice(0, nativeSummary.length)).toBe(nativeSummary);
			expect(second.summary.split(nativeSummary)).toHaveLength(2);
		},
	);

	it("reopens two batches using only each Base and the filenames in the summary", async () => {
		const { manager, host, configPath } = await setup({
			hotZone: 300,
			minPageTokens: 1,
			stream: twoDirectoryAnswers("p001 A\np002 B", "p003 C\np004 D"),
		});
		createWiring({ configPath })(host.api);
		prewarmEntries(manager);
		await finishPrewarm(host);
		const first = await appendSettledCompaction(host, manager);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		await finishPrewarm(host);
		await appendSettledCompaction(host, manager);

		const file = manager.getSessionFile();
		if (!file) throw new Error("missing session file");
		const latest = SessionManager.open(file).getLeafEntry();
		if (latest?.type !== "compaction") throw new Error("missing compaction");
		const firstMemory = (first.details as { memory: string }).memory;
		const latestMemory = (latest.details as { memory: string }).memory;
		expect(firstMemory).toContain("request excerpt: p001:");
		expect(latestMemory).toContain("request excerpt: p003:");
		expect(latestMemory).not.toContain("request excerpt: p001:");
		const directory = first.summary.slice(firstMemory.length);
		expect(latest.summary.startsWith(latestMemory + directory)).toBe(true);
		const batches = latest.summary.split("Base: ").slice(1);
		expect(batches).toHaveLength(2);
		const paths: string[] = [];
		for (const batch of batches) {
			const [base, ...names] = [...batch.matchAll(/`([^`]+)`/g)].map(
				(m) => m[1],
			);
			expect(names).toHaveLength(2);
			for (const name of names) paths.push(`${base}${name}`);
		}
		const { pages } = latest.details as { pages: { path: string }[] };
		expect(paths).toEqual(pages.map((page) => page.path.replaceAll("\\", "/")));
		const files = await Promise.all(
			paths.map((path) => readFile(path, "utf8")),
		);
		expect(files.map((text) => text.split("\n")[0])).toEqual([
			"# p001",
			"# p002",
			"# p003",
			"# p004",
		]);
	});

	it("keeps every page reachable after reopening even if the model only describes an old page", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 300 });
		prewarmEntries(manager);
		const stream = vi
			.fn<PrewarmStream>()
			.mockImplementationOnce(() =>
				answer("p001 First topic\n> First page -> p001"),
			)
			.mockImplementation(() =>
				answer("p001 Duplicate old topic\n> Old page -> p001"),
			);
		createWiring({ configPath, prewarm: { stream } })(host.api);

		await finishPrewarm(host);
		const first = await appendSettledCompaction(host, manager);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		await finishPrewarm(host);
		await appendSettledCompaction(host, manager);

		const sessionFile = manager.getSessionFile();
		if (sessionFile === undefined) throw new Error("missing session file");
		const latest = SessionManager.open(sessionFile)
			.getBranch()
			.findLast((entry) => entry.type === "compaction");
		if (latest === undefined) throw new Error("missing reopened compaction");
		const { pages } = latest.details as {
			pages: { number: number; path: string }[];
		};
		expect(pages.map((page) => page.number)).toEqual([1, 2]);
		expect(latest.summary).toContain(
			first.summary.slice(first.summary.indexOf("## Pages")),
		);
		const paths = Array.from(
			latest.summary.matchAll(/^- \x60([^\x60]+)\x60 /gm),
			(match) => match[1],
		);
		expect(paths).toEqual(pages.map((page) => page.path.replaceAll("\\", "/")));
		const contents = await Promise.all(
			pages.map((page) => readFile(page.path, "utf8")),
		);
		expect(contents[0]).toContain("## t1  user");
		expect(contents[1]).toContain("## t5  user");
		expect(contents[0]).not.toContain("## t5  user");
		expect(contents[1]).not.toContain("## t1  user");

		const secondPage = contents[1] ?? "";
		expect(secondPage).not.toContain(first.summary);
		expect(pages[1]?.path).toContain("p002-t5-9-");
		const indices = Array.from(
			secondPage.matchAll(/^## t(\d+) {2}/gm),
			(match) => Number(match[1]),
		);
		expect(indices).toEqual([5, 6, 8, 9]);

		const tail = stream.mock.calls[1]?.[1].messages.at(-1);
		expect(tail?.role === "user" ? tail.content : undefined).toContain(
			"\np002  ",
		);
		expect(tail?.role === "user" ? tail.content : undefined).not.toContain(
			"\np001  ",
		);
	});

	it("moves the directory into index-001.md at the boundary", async () => {
		const { manager, host, configPath } = await setup({
			index: { budgetTokens: 20 },
			stream: () => answer("p001 xxxx"),
		});
		prewarmEntries(manager);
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

		expect(compaction.summary).toContain("- 更早的历史：");
		expect(compaction.summary).toContain("index-001.md");
		const indexRef = (compaction.details as { indexRef?: string }).indexRef;
		expect(indexRef).toContain("index-001.md");
		const index = await readFile(indexRef ?? "", "utf8");
		expect(index).toContain(".md` xxxx");
	});
});
