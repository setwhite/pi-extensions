import { readFileSync, rmSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderId } from "../../src/config/index.ts";
import type {
	SearchOptions,
	SearchProvider,
	SearchResult,
} from "../../src/providers/index.ts";
import { createSearchTool, executeSearch } from "../../src/tools/search.ts";
import { firstText, makeConfig, rejectionOf } from "./fixtures.ts";

const RESULTS: SearchResult[] = [
	{ title: "示例结果", url: "https://example.com/a", snippet: "这是摘要" },
	{ title: "第二条", url: "https://example.com/b", snippet: "" },
];

function fakeProvider(id: ProviderId, results: SearchResult[] = []) {
	const seen: SearchOptions[] = [];
	const provider: SearchProvider = {
		id,
		async search(options) {
			seen.push(options);
			return results;
		},
	};
	return { provider, seen };
}

const config = makeConfig({
	apiKeys: { tavily: "tvly-key" },
	search: { defaultMaxResults: 5, maxResultsLimit: 10 },
});

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("executeSearch", () => {
	it("protects complete links from earlier long titles and snippets", async () => {
		const rows = Array.from({ length: 5 }, (_, i) => ({
			title: i === 1 ? "长标题".repeat(500) : `Title ${i}`,
			url: `https://example.org/${i}`,
			snippet: i === 0 ? "🧪".repeat(500) : "short evidence",
		}));
		const { provider } = fakeProvider("tavily", rows);
		const result = await executeSearch(
			{
				...config,
				context: {
					...config.context,
					maxInlineChars: 1000,
					spillToFile: false,
				},
			},
			{ query: "q" },
			undefined,
			{ provider },
		);
		const text = firstText(result);
		for (const row of rows) expect(text).toContain(row.url);
		expect(text).toContain("short evidence");
		expect(text).not.toMatch(/[\uD800-\uDFFF]/u);
		expect(
			Buffer.byteLength(text.split("\n\nNot written")[0] ?? ""),
		).toBeLessThanOrEqual(1000);
		expect(result.details.truncated).toBe(true);
		expect(result.details.results).toEqual(rows);
	});

	it("keeps ranked links on line overflow and spills the unabridged results", async () => {
		const rows = Array.from({ length: 20 }, (_, i) => ({
			title: `Result ${i}`,
			url: `https://example.org/doc/${i}/`,
			snippet: `Evidence ${i}`,
		}));
		const { provider } = fakeProvider("tavily", rows);
		const high = makeConfig({
			apiKeys: { tavily: "fixture" },
			search: { maxResultsLimit: 20 },
		});
		const params = { query: "q", max_results: 20 };
		const full = await executeSearch(high, params, undefined, { provider });
		const result = await executeSearch(
			{ ...high, context: { ...high.context, maxInlineLines: 50 } },
			params,
			undefined,
			{ provider },
		);
		const path = result.details.fullOutputPath;
		if (!path) throw new Error("missing spill path");
		try {
			const text = firstText(result);
			expect(result.details.truncated).toBe(true);
			expect(text).toContain(path);
			expect(
				text.split("\n\nFull output")[0]?.split("\n").length,
			).toBeLessThanOrEqual(50);
			expect(text.match(/https:\/\/example\.org\/doc\/\d+\//g)).toEqual(
				rows.map((r) => r.url),
			);
			expect(readFileSync(path, "utf8")).toBe(firstText(full));
		} finally {
			rmSync(path);
		}
	});

	it("skips a URL that cannot fit rather than dropping the next citation", async () => {
		const { provider } = fakeProvider("tavily", [
			{
				title: "big",
				url: `https://example.com/big?${"x".repeat(1200)}`,
				snippet: "",
			},
			...RESULTS,
		]);
		const result = await executeSearch(
			{
				...config,
				context: {
					...config.context,
					maxInlineChars: 1000,
					spillToFile: false,
				},
			},
			{ query: "q" },
			undefined,
			{ provider },
		);
		expect(firstText(result)).not.toContain("https://example.com/big");
		expect(firstText(result)).toContain("https://example.com/b");
		expect(result.details.truncated).toBe(true);
	});

	it("filters unusable and duplicate sources before enforcing the result limit", async () => {
		const first = {
			title: "first",
			url: "https://docs.example.org/a",
			snippet: "",
		};
		const { provider, seen } = fakeProvider("tavily", [
			{ ...first, url: "http://localhost/" },
			first,
			{ ...first, url: `${first.url}#other` },
			...RESULTS,
		]);
		const result = await executeSearch(
			config,
			{ query: "  docs ", max_results: 2 },
			undefined,
			{ provider },
		);
		expect(seen[0]?.query).toBe("docs");
		expect(result.details.results).toEqual([first, RESULTS[0]]);
		expect(firstText(result)).not.toContain("localhost");
		await expect(
			executeSearch(config, { query: "  " }, undefined, { provider }),
		).rejects.toThrow(/empty/);
		expect(seen).toHaveLength(1);
	});
	it("max_results 超上限时 clamp 到 maxResultsLimit，未传时用 defaultMaxResults", async () => {
		const capped = fakeProvider("tavily");
		await executeSearch(config, { query: "q", max_results: 999 }, undefined, {
			provider: capped.provider,
		});

		const fallback = fakeProvider("tavily");
		await executeSearch(config, { query: "q" }, undefined, {
			provider: fallback.provider,
		});

		expect(capped.seen[0]?.maxResults).toBe(10);
		expect(fallback.seen[0]?.maxResults).toBe(5);
	});

	it("信封含 provider、标题、URL 与摘要，details 结构化", async () => {
		const { provider } = fakeProvider("tavily", RESULTS);

		const result = await executeSearch(config, { query: "pi" }, undefined, {
			provider,
		});

		const text = firstText(result);
		expect(text).toContain("tavily");
		expect(text).toContain("示例结果");
		expect(text).toContain("https://example.com/a");
		expect(text).toContain("这是摘要");
		expect(result.details).toMatchObject({
			provider: "tavily",
			query: "pi",
			count: 2,
			truncated: false,
		});
	});

	it("WEB_SEARCH_PROVIDER 覆盖 config.provider", async () => {
		const { provider } = fakeProvider("exa", RESULTS);
		const envConfig = makeConfig({
			provider: "tavily",
			apiKeys: { exa: "exa-key" },
		});
		vi.stubEnv("WEB_SEARCH_PROVIDER", "exa");

		const result = await executeSearch(envConfig, { query: "q" }, undefined, {
			provider,
		});

		expect(result.details.provider).toBe("exa");
	});

	it("缺 key 时抛错并指明环境变量与配置键", async () => {
		const { provider } = fakeProvider("tavily", RESULTS);

		const error = await rejectionOf(
			executeSearch(makeConfig({ apiKeys: {} }), { query: "q" }, undefined, {
				provider,
			}),
		);

		expect(error.message).toContain("TAVILY_API_KEY");
		expect(error.message).toContain("config.apiKeys.tavily");
	});

	it("无结果时仍返回成功信封", async () => {
		const { provider } = fakeProvider("tavily", []);

		const result = await executeSearch(config, { query: "空" }, undefined, {
			provider,
		});

		expect(firstText(result)).toContain("No results returned");
		expect(result.details.count).toBe(0);
	});

	it("工具名来自配置，参数 schema 只有 query 与 max_results", () => {
		const tool = createSearchTool(
			makeConfig({
				tools: { web_search: { enabled: true, name: "find_web" } },
			}),
		);

		expect(tool.name).toBe("find_web");
		expect(Object.keys(tool.parameters.properties).sort()).toEqual([
			"max_results",
			"query",
		]);
		expect(JSON.stringify(tool.parameters)).not.toContain("anyOf");
	});
});
