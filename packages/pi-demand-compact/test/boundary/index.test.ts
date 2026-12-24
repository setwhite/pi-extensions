import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import { append, setup } from "./host.ts";
import {
	answer,
	appendSettledCompaction,
	finishPrewarm,
	prewarmEntries,
	settleCompaction,
} from "./prewarm.ts";

describe("directory index files", () => {
	it("writes one index containing every page row from a single prewarm", async () => {
		const stream = vi.fn(() => answer("p001 uuuu\np002 xxxx\np003 yyyy"));
		const { manager, host, configPath } = await setup({
			hotZone: 300,
			minPageTokens: 150,
			index: { budgetTokens: 20 },
		});
		prewarmEntries(manager);
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
		const compaction = await settleCompaction(host);
		expect(stream).toHaveBeenCalledTimes(1);

		const { indexRef, pages } = compaction.details as {
			indexRef: string;
			pages: { path: string }[];
		};
		expect(basename(indexRef)).toBe("index-001.md");
		expect(pages).toHaveLength(3);
		expect(compaction.summary).toContain(indexRef.replaceAll("\\", "/"));
		const index = await readFile(indexRef, "utf8");
		for (const page of pages) {
			expect(index).toContain(page.path.replaceAll("\\", "/"));
		}
		expect(compaction.summary).toContain("更早的历史：");
	});

	it("moves a pending index into the next cycle's index without losing rows", async () => {
		let calls = 0;
		const stream = vi.fn(() => {
			calls += 1;
			return answer(
				calls === 1
					? "p001 uuuu\np002 xxxx\np003 yyyy"
					: "p004 aaaa\np005 bbbb",
			);
		});
		const { manager, host, configPath } = await setup({
			hotZone: 300,
			minPageTokens: 150,
			index: { budgetTokens: 20 },
		});
		prewarmEntries(manager);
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
		const second = await settleCompaction(host);

		const firstDetails = first.details as {
			indexRef: string;
			pages: { path: string }[];
		};
		const secondDetails = second.details as {
			indexRef: string;
			pages: { path: string }[];
		};
		expect(basename(firstDetails.indexRef)).toBe("index-001.md");
		expect(basename(secondDetails.indexRef)).toBe("index-002.md");
		expect(secondDetails.pages).toHaveLength(5);
		const index = await readFile(secondDetails.indexRef, "utf8");
		const before = await readFile(firstDetails.indexRef, "utf8");
		for (const page of secondDetails.pages) {
			expect(index).toContain(basename(page.path));
		}
		expect(index.startsWith(before.trimEnd())).toBe(true);
	});

	it("preserves native summary text and appends only the new directory", async () => {
		const stream = vi.fn(() => answer("p001 主题"));
		const { manager, host, configPath } = await setup({
			hotZone: 300,
			minPageTokens: 10_000,
			index: { budgetTokens: 20 },
		});
		const ids = prewarmEntries(manager);
		const nativeSummary = "Native compaction summary\n\n- Keep this finding.";
		manager.appendCompaction(nativeSummary, ids[2] ?? "", 1500);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
		const compaction = await settleCompaction(host);

		expect(compaction.summary.startsWith(nativeSummary)).toBe(true);
		expect(compaction.summary.split(nativeSummary)).toHaveLength(2);
		expect(compaction.summary).toContain("更早的历史：");
		expect(
			existsSync((compaction.details as { indexRef: string }).indexRef),
		).toBe(true);
	});

	it("does not write pages before settlement", async () => {
		const stream = vi.fn(() => answer("p001 主题"));
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
			stream,
		});
		prewarmEntries(manager);
		createWiring({ configPath })(host.api);
		await finishPrewarm(host);
		expect(stream).toHaveBeenCalledTimes(1);
		expect(existsSync(pagesDir)).toBe(false);
		await settleCompaction(host);
		expect(existsSync(pagesDir)).toBe(true);
	});
});
