/**
 * 回归：桩 server 走完整链路（tools → provider/extractor → http/ → socket → 桩）。
 * 与 tools 单测的区别是不注入 fakeHttp，用真实 createHttpClient 发真请求。
 * SSRF 只认公网域名，所以 http/ 这一层把 example.test 换成本地桩的地址，其余（socket、响应解析）都是真的。
 */

import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpClient } from "../../src/http/index.ts";
import { createSearchProvider } from "../../src/providers/index.ts";
import { executeFetch } from "../../src/tools/fetch.ts";
import { executeSearch } from "../../src/tools/search.ts";
import { startTrackedStubServer } from "../stub.ts";
import { firstText, makeConfig } from "../tools/fixtures.ts";

const UA = "pi-web-search-lite/regression";
const spillDirs: string[] = [];

afterEach(() => {
	for (const dir of spillDirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

/** 真实客户端；只把 `example.test` 这层名字换成桩地址，SSRF 校验仍按原 URL 走。 */
function client(base?: string) {
	return createHttpClient({
		timeoutMs: 10_000,
		userAgent: UA,
		...(base === undefined
			? {}
			: {
					fetchImpl: (input: string | URL | Request, init?: RequestInit) =>
						fetch(String(input).replace("http://example.test", base), init),
				}),
	});
}

describe("回归：web_search 全链路", () => {
	it("真实 HTTP 客户端打到桩 Tavily，返回统一信封", async () => {
		const stub = await startTrackedStubServer(() => ({
			body: JSON.stringify({
				results: [
					{
						title: "Pi 文档",
						url: "https://example.test/docs",
						content: "  正文   段落  ",
					},
				],
			}),
		}));
		const config = makeConfig({ apiKeys: { tavily: "tvly-test" } });
		const provider = createSearchProvider("tavily", {
			http: client(),
			apiKey: "tvly-test",
			baseUrl: stub.base,
		});

		const result = await executeSearch(
			config,
			{ query: "pi agent" },
			undefined,
			{ provider },
		);

		expect(result.details).toMatchObject({
			provider: "tavily",
			query: "pi agent",
			count: 1,
			truncated: false,
			results: [
				{
					title: "Pi 文档",
					url: "https://example.test/docs",
					snippet: "正文 段落",
				},
			],
		});
		expect(firstText(result)).toContain("Pi 文档");
		const sent = stub.requests[0];
		expect(sent?.method).toBe("POST");
		expect(sent?.url).toBe("/search");
		expect(sent?.headers.authorization).toBe("Bearer tvly-test");
		expect(JSON.parse(sent?.body ?? "{}")).toEqual({
			query: "pi agent",
			max_results: 5,
		});
	});
});

describe("回归：web_fetch 全链路", () => {
	it("非 GitHub URL 未命中 handler → 抓取 → html 提取 → 截断落盘可续读", async () => {
		const body = `正文段落开头${"填充内容".repeat(400)}正文段落结尾`;
		const page = `<html><head><title>桩页面</title></head><body><p>${body}</p></body></html>`;
		const stub = await startTrackedStubServer(() => ({
			contentType: "text/html; charset=utf-8",
			body: page,
		}));
		const config = makeConfig({
			context: { maxInlineChars: 1_200, spillToFile: true },
			fetch: { extractors: ["html"], minChars: 0 },
		});

		const result = await executeFetch(
			config,
			{ url: "http://example.test/article" },
			undefined,
			{
				http: client(stub.base),
			},
		);

		expect(stub.requests[0]?.url).toBe("/article");
		expect(result.details.source).toBe("html");
		expect(result.details.title).toBe("桩页面");
		expect(result.details.truncated).toBe(true);

		const out = result.details.fullOutputPath;
		expect(out).toBeDefined();
		expect(existsSync(out ?? "")).toBe(true);
		if (out !== undefined) spillDirs.push(dirname(dirname(out)));
		const spilled = readFileSync(out ?? "", "utf-8");
		expect(spilled).toContain("正文段落开头");
		expect(spilled).toContain("正文段落结尾");
		expect(spilled).not.toContain("已截断");

		const text = firstText(result);
		expect(text).toContain("[... output truncated:");
		expect(text).toContain(out ?? "");
	});
});
