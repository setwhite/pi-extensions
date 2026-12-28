import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EXTRACTOR_IDS, type ExtractorId } from "../../src/config/index.ts";
import type {
	ExtractedContent,
	Extractor,
} from "../../src/extractors/index.ts";
import { resetGhProbeCache } from "../../src/handlers/github/gh.ts";
import type { GhExecutor } from "../../src/handlers/index.ts";
import { createFetchTool, executeFetch } from "../../src/tools/fetch.ts";
import { ghStub, ISSUE } from "../handlers/fixtures.ts";
import { fakeHttp, firstText, makeConfig, rejectionOf } from "./fixtures.ts";

const spilled: string[] = [];
afterEach(() => {
	// spill 路径是 <root>/<session>/<file>，连根一起删
	for (const path of spilled.splice(0))
		rmSync(dirname(dirname(path)), { recursive: true, force: true });
});

beforeEach(() => {
	resetGhProbeCache();
});

/** 计数用的提取器表；内容必须长于默认 minChars(200)，否则链会继续下一个。 */
function countingExtractors() {
	let calls = 0;
	const make = (id: ExtractorId): Extractor => ({
		id,
		unavailableReason: () => null,
		async extract(url): Promise<ExtractedContent> {
			calls += 1;
			return { url, title: `${id} 标题`, content: "提取正文".repeat(60) };
		},
	});
	const extractors = Object.fromEntries(
		EXTRACTOR_IDS.map((id) => [id, make(id)]),
	) as Record<ExtractorId, Extractor>;
	return { extractors, calls: () => calls };
}

describe("executeFetch：handler 与提取器链", () => {
	it("按提取器链抓取正文并标注来源", async () => {
		const http = fakeHttp(() => ({
			text: `<html><head><title>页面标题</title></head><body><p>${"正文段落内容".repeat(40)}</p></body></html>`,
		}));

		const result = await executeFetch(
			makeConfig(),
			{ url: "https://example.com/page" },
			undefined,
			{ http },
		);

		expect(result.details.source).toBe("html");
		expect(result.details.mode).toBe("extract");
		expect(result.details.title).toBe("页面标题");
		expect(firstText(result)).toContain("正文段落内容");
		expect(http.calls).toHaveLength(1);
	});

	it("命中 handler 时提取器链与 HTTP 都不被调用", async () => {
		const counted = countingExtractors();
		const http = fakeHttp(() => ({ text: "不该被请求" }));
		const stub = ghStub({
			reply: () => ({ ok: true, stdout: JSON.stringify(ISSUE), stderr: "" }),
		});

		const result = await executeFetch(
			makeConfig(),
			{ url: "https://github.com/o/r/issues/7" },
			undefined,
			{
				http,
				execGh: stub.exec,
				extractors: counted.extractors,
			},
		);

		expect(result.details.source).toBe("github");
		expect(result.details.handlerSkips).toEqual([]);
		expect(counted.calls()).toBe(0);
		expect(http.calls).toEqual([]);
	});

	it("handler 跳过时注明原因并顺延到链", async () => {
		const http = fakeHttp(() => ({
			text: `<html><title>GH 页面</title><body>${"回退正文".repeat(60)}</body></html>`,
		}));

		const stub = ghStub({
			version: {
				ok: false,
				stdout: "",
				stderr: "",
				error: "spawn gh ENOENT",
				code: "ENOENT",
			},
		});
		const result = await executeFetch(
			makeConfig(),
			{ url: "https://github.com/o/r/issues/7" },
			undefined,
			{ http, execGh: stub.exec },
		);

		expect(result.details.source).toBe("html");
		expect(result.details.handlerSkips?.[0]).toContain("gh command not found");
		expect(firstText(result)).toContain("handler skipped");
		expect(firstText(result)).toContain("回退正文");
		expect(http.calls).toHaveLength(1);
	});
});

describe("executeFetch：GitHub 页面类型没路由", () => {
	it("写明没走 gh 的原因，并按链抓取正文", async () => {
		const http = fakeHttp(() => ({
			text: `<html><title>wiki</title><body>${"wiki 正文".repeat(60)}</body></html>`,
		}));

		const result = await executeFetch(
			makeConfig(),
			{ url: "https://github.com/o/r/wiki" },
			undefined,
			{ http },
		);

		expect(result.details.source).toBe("html");
		expect(result.details.handlerSkips?.[0]).toContain("no gh route");
		expect(firstText(result)).toContain("no gh route");
		expect(firstText(result)).toContain("wiki 正文");
	});
});

describe("executeFetch：reddit URL 改写", () => {
	const REDDIT_POST = "https://www.reddit.com/r/rust/comments/1abc/title/";

	it("换域名后交给链，并注明原链接", async () => {
		const http = fakeHttp(() => ({
			text: `<html><head><title>redlib 页面</title></head><body><p>${"正文段落".repeat(60)}</p></body></html>`,
		}));

		const result = await executeFetch(
			makeConfig(),
			{ url: REDDIT_POST },
			undefined,
			{ http },
		);

		expect(http.calls.map((call) => call.url)).toEqual([
			"https://redlib.nadeko.net/r/rust/comments/1abc/title/",
		]);
		expect(result.details.url).toBe(
			"https://redlib.nadeko.net/r/rust/comments/1abc/title/",
		);
		expect(result.details.rewrittenFrom).toBe(REDDIT_POST);
		expect(firstText(result)).toContain(`Rewritten from: ${REDDIT_POST}`);
	});

	it("handlers.reddit.enabled 为 false 时抓原 URL，不注来路", async () => {
		const http = fakeHttp(() => ({
			text: `<html><head><title>reddit 页面</title></head><body><p>${"正文段落".repeat(60)}</p></body></html>`,
		}));

		const result = await executeFetch(
			makeConfig({ handlers: { reddit: { enabled: false } } }),
			{ url: REDDIT_POST },
			undefined,
			{ http },
		);

		expect(http.calls.map((call) => call.url)).toEqual([REDDIT_POST]);
		expect(result.details.rewrittenFrom).toBeUndefined();
		expect(firstText(result)).not.toContain("Rewritten from:");
		expect(result.details.handlerSkips?.[0]).toContain(
			"handlers.reddit.enabled",
		);
	});

	it("baseUrl 指向内网时拒绝，且不发请求", async () => {
		const http = fakeHttp(() => ({ text: "不该被请求" }));

		const error = await rejectionOf(
			executeFetch(
				makeConfig({
					handlers: { reddit: { baseUrl: "http://127.0.0.1:8080" } },
				}),
				{ url: REDDIT_POST },
				undefined,
				{ http },
			),
		);

		expect(error.message).toMatch(/私有|回环|link-local/);
		expect(http.calls).toEqual([]);
	});
});

describe("executeFetch：raw 与安全", () => {
	it("raw: true 时 handler 与提取器链都不被调用", async () => {
		const counted = countingExtractors();
		let ghCalls = 0;
		const execGh: GhExecutor = async () => {
			ghCalls += 1;
			return { ok: false, stdout: "", stderr: "", error: "spawn gh ENOENT" };
		};
		const http = fakeHttp(() => ({
			text: "RAW <b>BODY</b>",
			contentType: "text/plain",
		}));

		const result = await executeFetch(
			makeConfig({ fetch: { allowRaw: true } }),
			{ url: "https://example.com/raw", raw: true },
			undefined,
			{
				http,
				execGh,
				extractors: counted.extractors,
			},
		);

		expect(firstText(result)).toContain("RAW <b>BODY</b>");
		expect(result.details.mode).toBe("raw");
		expect(result.details.source).toBe("raw");
		expect(ghCalls).toBe(0);
		expect(counted.calls()).toBe(0);
		expect(http.calls).toHaveLength(1);
	});

	it("fetch.allowRaw 为 false 时 raw 抛错并指明配置键", async () => {
		const http = fakeHttp(() => ({ text: "raw" }));

		const error = await rejectionOf(
			executeFetch(
				makeConfig({ fetch: { allowRaw: false } }),
				{ url: "https://example.com/x", raw: true },
				undefined,
				{ http },
			),
		);

		expect(error.message).toContain("fetch.allowRaw");
		expect(http.calls).toEqual([]);
	});

	it("内网 URL 被拒且不发请求", async () => {
		const http = fakeHttp(() => ({ text: "不该被请求" }));

		const error = await rejectionOf(
			executeFetch(
				makeConfig(),
				{ url: "http://127.0.0.1:8080/x" },
				undefined,
				{ http },
			),
		);

		expect(error.message).toMatch(/私有|回环|link-local/);
		expect(http.calls).toEqual([]);
	});

	it("raw 是否进 schema 由 fetch.allowRaw 决定", () => {
		const properties = (tool: { parameters: unknown }) =>
			Object.keys((tool.parameters as { properties: object }).properties);

		expect(
			properties(createFetchTool(makeConfig({ fetch: { allowRaw: true } }))),
		).toContain("raw");
		expect(
			properties(createFetchTool(makeConfig({ fetch: { allowRaw: false } }))),
		).not.toContain("raw");
	});

	it("allowRaw 为 true 时 raw 是可选属性，required 只列 url", () => {
		const schema = createFetchTool(makeConfig({ fetch: { allowRaw: true } }))
			.parameters as {
			properties: Record<string, unknown>;
			required?: string[];
		};

		expect(schema.properties.raw).toBeDefined();
		expect(schema.required).toEqual(["url"]);
	});

	it("工具名取 config.tools.web_fetch.name", () => {
		const tool = createFetchTool(
			makeConfig({
				tools: { web_fetch: { enabled: true, name: "fetch_page" } },
			}),
		);

		expect(tool.name).toBe("fetch_page");
	});
});

describe("executeFetch: local passage selection", () => {
	it("keeps the definition and late exception after repeated mentions", async () => {
		const text = [
			`see submit\n${"a".repeat(900)}\n`.repeat(6),
			"### submit(job)\nRequires an explicit receipt.",
			"b".repeat(1200),
			"Exception: never submit a pending job twice.",
		].join("\n");
		const http = fakeHttp(() => ({ text, contentType: "text/markdown" }));
		const result = await executeFetch(
			makeConfig(),
			{
				url: "https://example.org/api",
				match: ["submit", "EXPIRED"],
			},
			undefined,
			{ http },
		);
		const visible = firstText(result);
		expect(visible).toContain("Requires an explicit receipt.");
		expect(visible).toContain("never submit a pending job twice");
		expect(visible).toContain("No literal match: term 2");
		expect(visible).toContain("partial");
		expect(http.calls).toHaveLength(1);
	});

	it("reserves space for a distant second term before repeating the first", async () => {
		const text = [
			`normal 30 days\n${"a".repeat(990)}\n`.repeat(6),
			"waiver 90 days",
		].join("");
		const http = fakeHttp(() => ({ text, contentType: "text/plain" }));
		const result = await executeFetch(
			makeConfig({ context: { maxInlineChars: 1000, spillToFile: false } }),
			{ url: "https://example.org/notice", match: ["normal", "waiver"] },
			undefined,
			{ http },
		);
		expect(firstText(result)).toContain("normal 30 days");
		expect(firstText(result)).toContain("waiver 90 days");
	});
	it("keeps one receipt per term when eight full windows cannot fit", async () => {
		const match = Array.from({ length: 8 }, (_, i) => `job-${i}`);
		const text = match
			.map((term) => `${"宽".repeat(500)}\n${term}: accepted\n`)
			.join("");
		const http = fakeHttp(() => ({ text, contentType: "text/plain" }));
		const result = await executeFetch(
			makeConfig({ context: { maxInlineChars: 1000, spillToFile: false } }),
			{ url: "https://example.org/batch", match },
			undefined,
			{ http },
		);
		const visible = firstText(result);
		for (const term of match) expect(visible).toContain(`${term}: accepted`);
		expect(
			Buffer.byteLength(visible.split("Not written to a temp file")[0] ?? ""),
		).toBeLessThanOrEqual(1002);
	});

	it("finds remote parts of one document before truncation and merges overlapping evidence", async () => {
		const text = [
			"preamble",
			"x".repeat(60000),
			"[api.v2] price 25.70 USD, release 2026-04-12",
			"y".repeat(5000),
			"migration step: beta",
		].join("\n");
		const http = fakeHttp(() => ({ text, contentType: "text/plain" }));
		const result = await executeFetch(
			makeConfig(),
			{
				url: "https://example.com/guide",
				match: ["[api.v2]", "release", "migration"],
			},
			undefined,
			{ http },
		);
		const path = result.details.fullOutputPath;
		if (path) spilled.push(path);
		expect(http.calls).toHaveLength(1);
		const visible = firstText(result);
		expect(visible).toContain("migration step: beta");
		expect(visible.match(/price 25\.70 USD/g)).toHaveLength(1);
		expect(visible).not.toContain("preamble");
		expect(visible.length).toBeLessThan(3000);
		expect(readFileSync(path ?? "", "utf8")).toContain(text);
	});

	it("spills the original if only the excerpt label pushes the view over budget", async () => {
		const text = `leading evidence${"x".repeat(160)}needle${"z".repeat(400)}needle${"z".repeat(450)}`;
		const http = fakeHttp(() => ({ text, contentType: "text/plain" }));
		const url = "https://example.org/";
		const plain = firstText(
			await executeFetch(makeConfig(), { url }, undefined, { http }),
		);
		const result = await executeFetch(
			makeConfig({ context: { maxInlineChars: Buffer.byteLength(plain) } }),
			{ url, match: ["needle"] },
			undefined,
			{ http },
		);
		const path = result.details.fullOutputPath;
		if (path) spilled.push(path);
		expect(readFileSync(path ?? "", "utf8")).toBe(plain);
	});

	it("ignores case and line wrapping in match terms", async () => {
		const http = fakeHttp(() => ({
			text: `${"filler ".repeat(200)}\nRetry\nLimit is 7.`,
			contentType: "text/plain",
		}));
		const result = await executeFetch(
			makeConfig(),
			{ url: "https://example.com/guide", match: ["retry limit"] },
			undefined,
			{ http },
		);
		expect(firstText(result)).toContain("Limit is 7.");
		expect(firstText(result)).not.toContain("No literal match");
	});

	it("answers a missed query with headings, so the page is not taken to lack the topic", async () => {
		const http = fakeHttp(() => ({
			text: "<h1>Manual</h1><h2>Soil</h2><p>secret body</p><h2>Frost quota</h2>",
			contentType: "text/html",
		}));
		const result = await executeFetch(
			makeConfig({ fetch: { minChars: 0 } }),
			{ url: "https://example.com/guide", match: ["霜冻"] },
			undefined,
			{ http },
		);
		expect(firstText(result)).toContain("No literal matches");
		expect(firstText(result)).toContain("## Frost quota");
		expect(firstText(result)).not.toContain("secret body");
	});

	it("shows only the page start for a missed query without headings, using one reader", async () => {
		const http = fakeHttp(() => ({
			text: "nonmatch ".repeat(5_000),
			contentType: "text/plain",
		}));
		const result = await executeFetch(
			makeConfig(),
			{ url: "https://example.com/guide", match: ["no such term"] },
			undefined,
			{ http },
		);
		expect(firstText(result)).toContain("No literal matches");
		expect(firstText(result)).toContain("nonmatch");
		expect(firstText(result).length).toBeLessThan(1_000);
		expect(result.details.fullOutputPath).toBeUndefined();
		expect(http.calls).toHaveLength(1);
	});

	it("preserves amount and Unicode boundaries and honors the page budget", async () => {
		const text =
			"x".repeat(500) +
			"25" +
			" ".repeat(159) +
			"price" +
			" ".repeat(449) +
			"😀" +
			"x".repeat(800) +
			"other" +
			"z".repeat(800);
		const http = fakeHttp(() => ({ text, contentType: "text/plain" }));
		const result = await executeFetch(
			makeConfig({
				fetch: { maxCharsPerPage: 1000 },
				context: { spillToFile: false },
			}),
			{ url: "https://example.com/", match: ["price", "other"] },
			undefined,
			{ http },
		);
		const visible = firstText(result);
		expect(visible).toContain("25");
		expect(visible).toContain("😀");
		expect(visible).not.toMatch(/[\uD800-\uDFFF]/u);
		expect(visible.length).toBeLessThan(1250);
	});

	it("rejects empty selectors or raw + match before a request", async () => {
		const http = fakeHttp(() => ({ text: "x" }));
		for (const extra of [{ match: [" "] }, { raw: true, match: ["x"] }]) {
			await expect(
				executeFetch(
					makeConfig({ fetch: { allowRaw: true } }),
					{ url: "https://example.com/", ...extra },
					undefined,
					{ http },
				),
			).rejects.toThrow(/match/);
		}
		expect(http.calls).toEqual([]);
	});
});

describe("executeFetch: saved document navigation", () => {
	const url = "https://example.org/guide";
	const text = [
		"# Guide",
		"Read this first.",
		"## Setup",
		"a".repeat(1500),
		"```sh",
		"## Not a section",
		"```",
		"## Limits",
		"b".repeat(2000),
		"### Exceptions",
		"Retry only if rejected.",
	].join("\r\n");
	const page = () => fakeHttp(() => ({ text, contentType: "text/markdown" }));

	it("points a missed query to exact saved lines, and only when a file is saved", async () => {
		const run = (spillToFile: boolean) =>
			executeFetch(
				makeConfig({ context: { maxInlineChars: 1000, spillToFile } }),
				{ url, match: ["霜冻"] },
				undefined,
				{ http: page() },
			);
		const result = await run(true);
		const path = result.details.fullOutputPath ?? "";
		spilled.push(path);
		const line = Number(
			/^(\d+) \| ### Exceptions$/m.exec(firstText(result))?.[1],
		);
		expect(readFileSync(path, "utf8").split("\n")[line - 1]?.trim()).toBe(
			"### Exceptions",
		);
		expect(firstText(await run(false))).toMatch(/^### Exceptions$/m);
	});

	it("points to exact saved lines without another request, excluding fenced examples", async () => {
		const http = page();
		const result = await executeFetch(
			makeConfig({ context: { maxInlineChars: 1000 } }),
			{ url },
			undefined,
			{ http },
		);
		const path = result.details.fullOutputPath;
		if (path) spilled.push(path);
		const view = firstText(result);
		expect(view).toContain("Read this first.");
		expect(view).toContain("offset");
		expect(view).not.toContain("Not a section");
		expect(view).not.toContain("Retry only if rejected.");
		const line = Number(/^(\d+) \| ### Exceptions$/m.exec(view)?.[1]);
		const saved = readFileSync(path ?? "", "utf8");
		expect(saved.split(/\r?\n/).slice(line - 1, line + 1)).toEqual([
			"### Exceptions",
			"Retry only if rejected.",
		]);
		expect(http.calls).toHaveLength(1);
	});

	it("keeps the opening when a dense index would silently lose later sections", async () => {
		const text = Array.from(
			{ length: 200 },
			(_, n) =>
				`## Version ${n}\n### Changed\nRelease note ${n} for readers verifying a migration.`,
		).join("\n");
		const http = fakeHttp(() => ({ text, contentType: "text/markdown" }));
		const result = await executeFetch(
			makeConfig({ context: { maxInlineChars: 1000 } }),
			{ url },
			undefined,
			{ http },
		);
		if (result.details.fullOutputPath)
			spilled.push(result.details.fullOutputPath);
		expect(firstText(result)).toContain("Release note 8");
		expect(firstText(result)).not.toContain("line | title");
	});

	it("does not end the opening with a heading whose body is only in the saved file", async () => {
		const text = [
			"# Guide",
			...Array.from({ length: 14 }, () => "welcome"),
			"## Limits",
			"Only for verified accounts.",
			"a".repeat(5000),
			"## Next",
		].join("\n");
		const http = fakeHttp(() => ({ text, contentType: "text/markdown" }));
		const result = await executeFetch(
			makeConfig({ context: { maxInlineChars: 1000 } }),
			{ url },
			undefined,
			{ http },
		);
		if (result.details.fullOutputPath)
			spilled.push(result.details.fullOutputPath);
		expect(firstText(result)).toContain("| ## Limits");
		expect(firstText(result)).not.toMatch(/^## Limits$/m);
	});

	it("keeps the opening if a file cannot be written", async () => {
		const result = await executeFetch(
			makeConfig({
				spillRoot: import.meta.filename,
				context: { maxInlineChars: 1000 },
			}),
			{ url },
			undefined,
			{ http: page() },
		);
		expect(firstText(result)).toContain("Full output not written");
		expect(firstText(result)).toContain("Read this first.");
		expect(firstText(result)).not.toContain("line | title");
		expect(result.details.fullOutputPath).toBeUndefined();
	});

	it("never advertises a missing file, or replaces a complete page with an outline", async () => {
		for (const maxInlineChars of [1000, 10000]) {
			const result = await executeFetch(
				makeConfig({ context: { maxInlineChars, spillToFile: false } }),
				{ url },
				undefined,
				{ http: page() },
			);
			expect(firstText(result)).not.toContain("offset");
			expect(firstText(result)).toContain("Read this first.");
			if (maxInlineChars === 10000)
				expect(firstText(result)).toContain("Retry only if rejected.");
		}
	});
});

describe("executeFetch：截断与失败", () => {
	it("超 context 上限时截断并写临时文件", async () => {
		const http = fakeHttp(() => ({
			text: `<html><title>长页</title><body>${"长正文".repeat(3_000)}</body></html>`,
		}));

		const result = await executeFetch(
			makeConfig({
				context: {
					maxInlineChars: 4_000,
					maxInlineLines: 100,
					spillToFile: true,
				},
			}),
			{
				url: "https://example.com/long",
			},
			undefined,
			{ http },
		);
		const path = result.details.fullOutputPath;
		if (path) spilled.push(path);

		expect(result.details.truncated).toBe(true);
		expect(path).toBeTruthy();
		expect(firstText(result)).toContain("[... output truncated:");
		// visibleChars 反映截断后的可见量，避免 chars（截断前）让模型误以为「已拿全」
		expect(result.details.visibleChars).toBe(firstText(result).length);
		expect(result.details.visibleChars).toBeLessThan(result.details.chars);
		expect(existsSync(path ?? "")).toBe(true);
		expect(readFileSync(path ?? "", "utf-8")).toContain("长正文");
	});

	it.each([
		{ source: "html", maxInlineChars: null },
		{ source: "html", maxInlineChars: 1_000 },
		{ source: "github", maxInlineChars: null },
	])(
		"$source 正文先被截断时，spill 仍保留尾部（内联上限 $maxInlineChars）",
		async ({ source, maxInlineChars }) => {
			const tail = "END OF THE FULL ARTICLE";
			const body = "Useful words in the full article. ".repeat(100) + tail;
			const http = fakeHttp(() => ({
				text: `<html><body><article><p>${body}</p></article></body></html>`,
			}));
			const stub = ghStub({
				reply: () => ({
					ok: true,
					stdout: JSON.stringify({ ...ISSUE, body }),
					stderr: "",
				}),
			});
			const result = await executeFetch(
				makeConfig({
					fetch: { extractors: ["html"], maxCharsPerPage: 1_000 },
					handlers: { github: { maxChars: 1_000 } },
					context: { maxInlineChars, spillToFile: true },
				}),
				{
					url:
						source === "github"
							? "https://github.com/o/r/issues/7"
							: "https://example.com/long",
				},
				undefined,
				{ http, execGh: stub.exec },
			);
			const path = result.details.fullOutputPath;
			if (path) spilled.push(path);

			expect(result.details.source).toBe(source);
			expect(result.details.truncated).toBe(true);
			expect(firstText(result)).not.toContain(tail);
			expect(path).toBeDefined();
			expect(readFileSync(path ?? "", "utf-8")).toContain(tail);
		},
	);

	it("全部提取器失败时抛错并汇总原因", async () => {
		const http = fakeHttp(() => ({ text: "<html><body>太短</body></html>" }));

		// 显式带上 provider 提取器，才能同时覆盖「无 key 跳过」与「失败顺延」两种原因汇总。
		const config = makeConfig({
			fetch: { extractors: ["html", "tavily", "exa"] },
		});
		const error = await rejectionOf(
			executeFetch(config, { url: "https://example.com/short" }, undefined, {
				http,
			}),
		);

		expect(error.message).toContain("all extractors failed");
		expect(error.message).toContain("tavily");
		expect(error.message).toContain("TAVILY_API_KEY");
		expect(error.message).toContain("html");
		expect(error.message).toContain("content too short");
	});
});
