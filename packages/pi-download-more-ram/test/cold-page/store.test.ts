import {
	mkdtemp,
	readdir,
	readFile,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import {
	type CacheTarget,
	type PageTarget,
	readPage,
	readSummaryCache,
	writePage,
	writeSummaryCache,
} from "../../src/cold-page/index.ts";

const BODY = "# Archived\n\nturn 1 body\n";
/** BODY 与 OTHER 的内容指纹字面量：SHA-256 前 16 位，不在测试里重算。 */
const BODY_FP = "615622c2a85ed8f4";
const OTHER = "# Archived\n\nturn 2 body\n";
const OTHER_FP = "9a3374c545a4cf3d";

const temps: string[] = [];

/** 每个用例一个真临时目录，跑完全部删掉：系统临时目录零残留。 */
async function temporaryAgentDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "pi-download-more-ram-page-"));
	temps.push(dir);
	return dir;
}

afterEach(async () => {
	for (const dir of temps.splice(0))
		await rm(dir, { recursive: true, force: true });
});

function target(
	agentDir: string,
	overrides: Partial<PageTarget> = {},
): PageTarget {
	return {
		agentDir,
		sessionId: "sess/1",
		kind: "entry",
		entryId: "e-1",
		content: BODY,
		...overrides,
	};
}

describe("writePage", () => {
	it("writes the original to pages/<sessionKey>/<entryId>-<fingerprint>.md", async () => {
		const agentDir = await temporaryAgentDir();
		const files = await writePage(target(agentDir));
		const directory = join(agentDir, "pi-download-more-ram", "pages", "sess_1");

		expect(files.directory).toBe(directory);
		expect(files.page).toBe(join(directory, `entry-e-1-${BODY_FP}.md`));
		expect(files.summary).toBe(
			join(directory, `entry-e-1-${BODY_FP}.summary.json`),
		);
		expect(await readFile(files.page, "utf8")).toBe(BODY);
	});

	it("leaves no temporary file behind", async () => {
		const files = await writePage(target(await temporaryAgentDir()));

		expect(await readdir(files.directory)).toEqual([`entry-e-1-${BODY_FP}.md`]);
	});
});

describe("writePage twice", () => {
	it("skips the second write and keeps the mtime", async () => {
		const agentDir = await temporaryAgentDir();
		const first = await writePage(target(agentDir));
		const before = await stat(first.page);
		await delay(20);
		const second = await writePage(target(agentDir));
		const after = await stat(second.page);

		expect(second.page).toBe(first.page);
		expect(after.mtimeMs).toBe(before.mtimeMs);
		expect(await readFile(second.page, "utf8")).toBe(BODY);
	});

	it("lands different content in its own file and keeps the first page", async () => {
		const agentDir = await temporaryAgentDir();
		const first = await writePage(target(agentDir));
		const second = await writePage(target(agentDir, { content: OTHER }));

		expect(second.page).toBe(join(first.directory, `entry-e-1-${OTHER_FP}.md`));
		expect(await readPage(target(agentDir))).toBe(BODY);
		expect(await readPage(target(agentDir, { content: OTHER }))).toBe(OTHER);
	});
});

describe("path safety", () => {
	it("keeps a hostile session id and entry id inside pages/", async () => {
		const agentDir = await temporaryAgentDir();
		const hostile = { sessionId: "../../escape", entryId: "../.." };
		const files = await writePage(target(agentDir, hostile));
		const pages = join(agentDir, "pi-download-more-ram", "pages");

		expect(files.page.startsWith(pages)).toBe(true);
		expect(await readdir(join(agentDir, "pi-download-more-ram"))).toEqual([
			"pages",
		]);
		expect(await readPage(target(agentDir, hostile))).toBe(BODY);
	});
});

describe("readPage", () => {
	it("returns undefined when the page was never written", async () => {
		expect(await readPage(target(await temporaryAgentDir()))).toBeUndefined();
	});
});

function cacheTarget(
	agentDir: string,
	overrides: Partial<CacheTarget> = {},
): CacheTarget {
	return {
		agentDir,
		sessionId: "sess/1",
		kind: "chunk",
		id: "e-1",
		content: BODY,
		...overrides,
	};
}

describe("writeSummaryCache / readSummaryCache", () => {
	it("writes only .summary.json without creating any .md file", async () => {
		const agentDir = await temporaryAgentDir();
		const chunk = cacheTarget(agentDir);
		const reduce = cacheTarget(agentDir, {
			kind: "reduce",
			id: "merge",
			content: OTHER,
		});
		const record = { notice: "n", facts: ["ran tests"], open: [], done: [] };

		const chunkPath = await writeSummaryCache(chunk, record);
		const reducePath = await writeSummaryCache(reduce, record);
		const dir = join(agentDir, "pi-download-more-ram", "pages", "sess_1");
		const names = (await readdir(dir)).sort();

		expect(chunkPath).toBe(join(dir, `chunk-e-1-${BODY_FP}.summary.json`));
		expect(reducePath).toBe(join(dir, `reduce-merge-${OTHER_FP}.summary.json`));
		expect(names).toEqual([
			`chunk-e-1-${BODY_FP}.summary.json`,
			`reduce-merge-${OTHER_FP}.summary.json`,
		]);
		expect(names.some((name) => name.endsWith(".md"))).toBe(false);
		expect(await readSummaryCache(chunk)).toEqual(record);
		expect(await readSummaryCache(reduce)).toEqual(record);
	});

	it("replaces a corrupt cache instead of staying stuck on the first write", async () => {
		const agentDir = await temporaryAgentDir();
		const chunk = cacheTarget(agentDir);
		const path = await writeSummaryCache(chunk, { notice: "seed" });
		await writeFile(path, '{ "topic": ', "utf8");
		const record = { notice: "n", facts: ["ran pnpm test"] };

		await writeSummaryCache(chunk, record);

		expect(await readSummaryCache(chunk)).toEqual(record);
		expect(
			await readdir(join(agentDir, "pi-download-more-ram", "pages", "sess_1")),
		).toEqual([`chunk-e-1-${BODY_FP}.summary.json`]);
	});

	it("overwrites a recomputed record atomically", async () => {
		const agentDir = await temporaryAgentDir();
		const chunk = cacheTarget(agentDir);

		await writeSummaryCache(chunk, { notice: "old" });
		await writeSummaryCache(chunk, { notice: "new" });

		expect(await readSummaryCache(chunk)).toEqual({ notice: "new" });
	});

	it("publishes one cache per round under concurrent writers without a rename failure", async () => {
		const agentDir = await temporaryAgentDir();
		const chunk = cacheTarget(agentDir);
		const failures: string[] = [];

		for (let round = 0; round < 20; round += 1) {
			const settled = await Promise.allSettled([
				writeSummaryCache(chunk, { notice: `a${round}` }),
				writeSummaryCache(chunk, { notice: `b${round}` }),
			]);
			for (const result of settled) {
				if (result.status === "rejected") failures.push(String(result.reason));
			}
		}

		expect(failures).toEqual([]);
		expect(await readSummaryCache(chunk)).toMatchObject({
			notice: expect.stringMatching(/^[ab]19$/),
		});
		expect(
			await readdir(join(agentDir, "pi-download-more-ram", "pages", "sess_1")),
		).toEqual([`chunk-e-1-${BODY_FP}.summary.json`]);
	});

	it("returns undefined when the cache was never written", async () => {
		expect(
			await readSummaryCache(cacheTarget(await temporaryAgentDir())),
		).toBeUndefined();
	});

	it("treats a broken JSON cache as a miss", async () => {
		const agentDir = await temporaryAgentDir();
		const chunk = cacheTarget(agentDir);
		const path = await writeSummaryCache(chunk, { notice: "seed" });
		await writeFile(path, '{ "topic": ', "utf8");

		expect(await readSummaryCache(chunk)).toBeUndefined();
	});

	it("treats a cache that is not a JSON object as a miss", async () => {
		for (const body of ['["a"]', '"text"', "42", "null"]) {
			const agentDir = await temporaryAgentDir();
			const chunk = cacheTarget(agentDir);
			const path = await writeSummaryCache(chunk, { notice: "seed" });
			await writeFile(path, body, "utf8");

			expect(await readSummaryCache(chunk), body).toBeUndefined();
		}
	});
});
