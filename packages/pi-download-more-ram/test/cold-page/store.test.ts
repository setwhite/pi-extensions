import { mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import {
	type PageTarget,
	readPage,
	readSummary,
	writePage,
	writeSummary,
} from "../../src/cold-page/index.ts";

const BODY = "# Archived\n\nturn 1 body\n";
/** BODY 与 OTHER 的内容指纹字面量：SHA-256 前 16 位，不在测试里重算。 */
const BODY_FP = "615622c2a85ed8f4";
const OTHER = "# Archived\n\nturn 2 body\n";
const OTHER_FP = "9a3374c545a4cf3d";

async function temporaryAgentDir(): Promise<string> {
	return mkdtemp(join(tmpdir(), "pi-download-more-ram-page-"));
}

function target(
	agentDir: string,
	overrides: Partial<PageTarget> = {},
): PageTarget {
	return {
		agentDir,
		sessionId: "sess/1",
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
		expect(files.page).toBe(join(directory, `e-1-${BODY_FP}.md`));
		expect(files.summary).toBe(join(directory, `e-1-${BODY_FP}.summary.json`));
		expect(await readFile(files.page, "utf8")).toBe(BODY);
	});

	it("leaves no temporary file behind", async () => {
		const files = await writePage(target(await temporaryAgentDir()));

		expect(await readdir(files.directory)).toEqual([`e-1-${BODY_FP}.md`]);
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

		expect(second.page).toBe(join(first.directory, `e-1-${OTHER_FP}.md`));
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

describe("writeSummary", () => {
	it("round-trips the prewarm record next to the original", async () => {
		const agentDir = await temporaryAgentDir();
		const record = { topic: "tests", kept: ["a", "b"], turns: 2 };
		const files = await writeSummary(target(agentDir), record);

		expect(files.summary).toBe(
			join(files.directory, `e-1-${BODY_FP}.summary.json`),
		);
		expect(await readSummary(target(agentDir))).toEqual(record);
	});
});

describe("readSummary", () => {
	it("returns undefined when the cache was never written", async () => {
		expect(
			await readSummary(target(await temporaryAgentDir())),
		).toBeUndefined();
	});

	it("treats a broken JSON cache as a miss", async () => {
		const agentDir = await temporaryAgentDir();
		const files = await writePage(target(agentDir));
		await writeFile(files.summary, '{ "topic": ', "utf8");

		expect(await readSummary(target(agentDir))).toBeUndefined();
	});

	it("treats a cache that is not a JSON object as a miss", async () => {
		for (const body of ['["a"]', '"text"', "42", "null"]) {
			const agentDir = await temporaryAgentDir();
			const files = await writePage(target(agentDir));
			await writeFile(files.summary, body, "utf8");

			expect(await readSummary(target(agentDir)), body).toBeUndefined();
		}
	});
});
