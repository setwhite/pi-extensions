import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
	type AgentBeforeSettleEventResult,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import type { PrewarmStream } from "../../src/prewarm/index.ts";
import { append, setup } from "./host.ts";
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
	it("fails the commit when the index target is occupied and retries at the next number", async () => {
		const stream = twoDirectoryAnswers(
			"p001 one\np002 two",
			"p003 three\np004 four",
		);
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			minPageTokens: 1,
			index: { budgetTokens: 20 },
		});
		prewarmEntries(manager);
		const leaf = manager.getLeafId() ?? "";
		const indexDir = join(
			pagesDir,
			manager.getSessionId().slice(0, 8),
			leaf.slice(0, 8),
		);
		const indexPath = join(indexDir, "index-001.md");
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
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

		await finishPrewarm(host);
		const compaction = await settleCompaction(host);

		const { indexRef, pages } = compaction.details as {
			indexRef: string;
			pages: { number: number }[];
		};
		expect(basename(indexRef)).toBe("index-002.md");
		expect(pages.map((page) => page.number)).toEqual([3, 4]);
		const index = await readFile(indexRef, "utf8");
		expect(index).toContain("three");
		expect(index).toContain("four");
		expect(await readFile(indexPath, "utf8")).toBe("foreign index");
	});

	it("moves pending index rows into the replacement index without writing the superseded file", async () => {
		const { host, pagesDir } = await twoReadyPrewarms({ budgetTokens: 20 });

		const compaction = await settleCompaction(host);

		const { indexRef } = compaction.details as { indexRef: string };
		expect(basename(indexRef)).toBe("index-002.md");
		expect(compaction.summary).toContain(indexRef.replaceAll("\\", "/"));
		const index = await readFile(indexRef, "utf8");
		const { pages } = compaction.details as { pages: { path: string }[] };
		expect(index.trimEnd().split("\n")).toEqual([
			`- \`${pages[0]?.path.replaceAll("\\", "/")}\` First topic`,
			`- \`${pages[1]?.path.replaceAll("\\", "/")}\` Second topic`,
		]);
		const files = await readdir(pagesDir, { recursive: true });
		expect(
			files
				.map((path) => basename(path))
				.filter((name) => name.startsWith("index-")),
		).toEqual(["index-002.md"]);
	});

	it.each(["pending", "committed"] as const)(
		"preserves the native summary when moving a %s index again",
		async (state) => {
			const { manager, host, configPath } = await setup({
				hotZone: 300,
				index: { budgetTokens: 20 },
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
			createWiring({
				configPath,
				prewarm: { stream: twoDirectoryAnswers() },
			})(host.api);

			await finishPrewarm(host);
			if (state === "committed") {
				const first = await appendSettledCompaction(host, manager);
				expect(first.summary).toContain("index-001.md");
				expect(first.summary.slice(0, nativeSummary.length)).toBe(
					nativeSummary,
				);
			}
			append(manager, turns);
			await finishPrewarm(host);
			const second = await settleCompaction(host);

			const { indexRef } = second.details as { indexRef: string };
			expect(basename(indexRef)).toBe("index-002.md");
			expect(second.summary).toContain(indexRef.replaceAll("\\", "/"));
			const index = await readFile(indexRef, "utf8");
			expect(index.trimEnd().split("\n")).toEqual([
				expect.stringMatching(/^- `.+\.md` First topic$/),
				expect.stringMatching(/^- `.+\.md` Second topic$/),
			]);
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
		expect(latest.summary.startsWith(first.summary)).toBe(true);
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
		expect(latest.summary.startsWith(first.summary)).toBe(true);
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
			stream: () => answer("p001 实现落地：页文件怎么写"),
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
		expect(index).toContain(".md` 实现落地：页文件怎么写");
	});
});
