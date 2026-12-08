import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../src/config/index.ts";
import type { TranscriptMessage } from "../../src/summary/contract.ts";
import { programmaticSummary } from "../../src/summary/programmatic.ts";

const NOTICE = DEFAULTS.guidance.archiveNotice;

/** 只取 file 事实：路径抽取的用例不关心命令与预览。 */
function files(text: string): string[] {
	return extract(text).facts.filter((fact) => fact.startsWith("file: "));
}

const OUTPUT = [
	"$ pnpm test",
	"src/summary/chunk.ts: 5 tests passed",
	"the middle of the output stays out of the preview",
	"exit code 1",
].join("\n");

function toolMessage(text: string): TranscriptMessage {
	return { role: "tool", text, tokens: 9000 };
}

function extract(text: string) {
	return programmaticSummary({ notice: NOTICE, messages: [toolMessage(text)] });
}

describe("programmaticSummary", () => {
	it("extracts commands, exit codes, paths and head and tail previews", () => {
		expect(extract(OUTPUT).facts).toEqual([
			"command: pnpm test",
			"exit code: 1",
			"file: src/summary/chunk.ts",
			"head: $ pnpm test",
			"tail: exit code 1",
		]);
	});

	it("keeps the archive notice", () => {
		expect(extract(OUTPUT).notice).toBe(NOTICE);
	});

	it("renders no pointer: the compaction layer owns page paths", () => {
		expect(extract(OUTPUT)).not.toHaveProperty("pointers");
	});

	it("keeps the head of the first message and the tail of the last", () => {
		const record = programmaticSummary({
			notice: NOTICE,
			messages: [toolMessage("first head"), toolMessage("last tail")],
		});

		expect(record.facts).toEqual(["head: first head", "tail: last tail"]);
	});

	it("extracts a percent-encoded windows path from a markdown link whole", () => {
		const record = extract(
			"[incremental-lane.ts](file:///C:/Users/Charles%20Liu/Desktop/repos/incremental-lane.ts)",
		);

		expect(record.facts).toContain(
			"file: C:/Users/Charles Liu/Desktop/repos/incremental-lane.ts",
		);
		// 修复前的正则从 %20 之后开始匹配，路径被截成 20Liu/Desktop/...
		expect(record.facts.filter((fact) => fact.startsWith("file: "))).toEqual([
			"file: C:/Users/Charles Liu/Desktop/repos/incremental-lane.ts",
		]);
	});

	it("accepts backslash separators and spaces in a long path", () => {
		const record = extract(
			"opened C:\\Users\\Charles Liu\\Desktop\\lane.ts today",
		);

		expect(record.facts).toContain(
			"file: C:/Users/Charles Liu/Desktop/lane.ts",
		);
	});

	it("keeps two paths apart when the first one has no extension", () => {
		const record = extract("/a/b then /c/d.md");

		expect(record.facts.filter((fact) => fact.startsWith("file: "))).toEqual([
			"file: /c/d.md",
		]);
	});

	it("keeps a path whose directories start with a dot whole", () => {
		// .config / .next / .venv 都满足 `.字母数字`，惰性截断会把目录当成文件名。
		expect(files("/repo/src/.next/static/x.js")).toEqual([
			"file: /repo/src/.next/static/x.js",
		]);
		expect(files("/home/u/.config/x.json")).toEqual([
			"file: /home/u/.config/x.json",
		]);
		expect(files("/a/b.md/c.d")).toEqual(["file: /a/b.md/c.d"]);
	});

	it("ends a path where a wrapper or marker starts", () => {
		expect(files("see `/a/b/.next/c.ts` here")).toEqual([
			"file: /a/b/.next/c.ts",
		]);
		expect(files("diff /a/b.ts#L12 then /c/d.md")).toEqual([
			"file: /a/b.ts",
			"file: /c/d.md",
		]);
	});

	it("never reports the tail of a dotted path as a second path", () => {
		// 截断后剩下的 "/static/x.js" 长得像真绝对路径，模型按它回读会扑空。
		expect(files("/Users/me/.venv/bin/python3.py")).toEqual([
			"file: /Users/me/.venv/bin/python3.py",
		]);
		expect(files("C:/repo/.next/static/x.js")).toEqual([
			"file: C:/repo/.next/static/x.js",
		]);
	});

	it("stays far below 100ms on a 120KB line without an extension", () => {
		const inputs = [
			"ab+/".repeat(30_000),
			"QUJD/".repeat(20_000),
			"aGVsbG8v".repeat(15_000),
		];

		for (const text of inputs) {
			expect(text.length).toBeGreaterThanOrEqual(100_000);
			const started = performance.now();
			extract(text);
			const elapsed = performance.now() - started;
			expect(elapsed, `${text.length} chars took ${elapsed}ms`).toBeLessThan(
				100,
			);
		}
	});

	it("stays far below 100ms on a 1MB line with 25k paths", () => {
		const text = Array.from(
			{ length: 25_000 },
			(_value, index) => `/very/long/repo/src/.pkg${index}/module${index}.ts`,
		).join(" ");

		expect(text.length).toBeGreaterThan(1_000_000);
		const started = performance.now();
		const record = extract(text);
		const elapsed = performance.now() - started;

		expect(elapsed, `${text.length} chars took ${elapsed}ms`).toBeLessThan(100);
		expect(
			record.facts.filter((fact) => fact.startsWith("file: ")),
		).toHaveLength(10);
	});

	it("lists a path once when it appears as a link and as a bare token", () => {
		const path = "C:/Users/Charles Liu/Desktop/lane.ts";
		const record = extract(`[lane](${path}) and ${path}`);

		expect(
			record.facts.filter((fact) => fact.startsWith("file: ")),
		).toHaveLength(1);
	});

	it("caps the file facts and keeps the first ones in order", () => {
		const text = Array.from(
			{ length: 14 },
			(_value, index) => `src/dir/file${index}.ts`,
		).join("\n");
		const record = extract(text);

		expect(
			record.facts.filter((fact) => fact.startsWith("file: ")),
		).toHaveLength(10);
		expect(record.facts).toContain("file: src/dir/file0.ts");
	});

	it("never cuts a surrogate pair in half in a preview", () => {
		const record = extract(`${"a".repeat(79)}😀`);

		expect(record.facts[0]).toBe(`head: ${"a".repeat(79)}😀`);
		expect(record.facts[0]).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
	});

	it("leaves out the tail when it repeats the head", () => {
		const record = extract("only one line");

		expect(record.facts).toEqual(["head: only one line"]);
	});
});
