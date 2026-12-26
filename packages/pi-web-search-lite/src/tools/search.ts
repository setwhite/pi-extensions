/** web_search 工具：provider 两层解析（env > config）、max_results clamp、统一结果信封与截断。 */

import { type Static, Type } from "typebox";
import type { ProviderId, ResolvedConfig } from "../config/index.ts";
import { createHttpClient, type HttpClient } from "../http/index.ts";
import {
	createSearchProvider,
	resolveApiKey,
	resolveProviderId,
	type SearchProvider,
	type SearchResult,
} from "../providers/index.ts";
import { assertPublicUrl, SsrfError } from "../ssrf/index.ts";
import { renderSearchCall, renderSearchResult } from "./render.ts";
import {
	type AgentToolResult,
	buildToolResult,
	finalizeContent,
	type InlineLimits,
	type ToolDefinition,
} from "./result.ts";

export interface SearchParams {
	query: string;
	max_results?: number;
}

export interface SearchOverrides {
	http?: HttpClient;
	/** 测试注入；缺省按 providerId 构造。 */
	provider?: SearchProvider;
}

export interface SearchDetails {
	provider: ProviderId;
	query: string;
	count: number;
	results: SearchResult[];
	truncated: boolean;
	fullOutputPath?: string;
}

/** clamp 到 1–search.maxResultsLimit；缺省或非法值退回 search.defaultMaxResults。 */
export function clampMaxResults(
	requested: number | undefined,
	config: ResolvedConfig,
): number {
	const value = Number.isFinite(requested)
		? Math.trunc(requested as number)
		: config.search.defaultMaxResults;
	return Math.min(Math.max(1, value), config.search.maxResultsLimit);
}

// Use the fetch policy for citations, retain ranking and the original URL.
function distinctSources(items: SearchResult[], limit: number): SearchResult[] {
	const seen = new Set<string>();
	const results: SearchResult[] = [];
	for (const item of items) {
		let url: URL;
		try {
			url = assertPublicUrl(item.url);
		} catch (error) {
			if (error instanceof SsrfError) continue;
			throw error;
		}
		url.hash = "";
		if (seen.has(url.href)) continue;
		seen.add(url.href);
		results.push(item);
		if (results.length === limit) break;
	}
	return results;
}

/** 超限时先放完整链接，标题与摘要共用剩余字节。 */
function fitCitations(
	header: string,
	results: SearchResult[],
	{ maxBytes, maxLines }: InlineLimits,
): string {
	const prefix = `${header}\n[... output truncated: shortened or omitted results ...]`;
	let room = maxBytes - Buffer.byteLength(prefix);
	const rows: { link: string; item: SearchResult }[] = [];
	for (const [index, item] of results.entries()) {
		const link = `\n${index + 1}. ${item.url}`;
		const cost = Buffer.byteLength(link);
		if (cost > room || rows.length + 2 >= maxLines) continue;
		rows.push({ link, item });
		room -= cost;
	}
	let text = prefix;
	for (const [i, { link, item }] of rows.entries()) {
		text += link;
		if (rows.length + i + 2 >= maxLines) continue;
		const title = item.title === item.url ? "" : item.title;
		const prose = [title, item.snippet].filter(Boolean).join(" — ");
		if (!prose) continue;
		const share = Math.floor(room / (rows.length - i));
		const line = `\n   ${prose}`;
		const excerpt = bytePrefix(line, share);
		text += excerpt;
		room -= Buffer.byteLength(excerpt);
	}
	return text;
}

function bytePrefix(line: string, budget: number): string {
	if (Buffer.byteLength(line) <= budget) return line;
	let end = 0;
	let remaining = budget - Buffer.byteLength("…");
	for (const ch of line) {
		remaining -= Buffer.byteLength(ch);
		if (remaining < 0) break;
		end += ch.length;
	}
	// 不把金额、版本号或日期的前半段当成完整数值。
	const numeric = /[\d.,:/%-]/;
	if (numeric.test(line.charAt(end))) {
		while (end > 0 && numeric.test(line.charAt(end - 1))) end--;
	}
	const excerpt = line.slice(0, end);
	return excerpt.trim() ? `${excerpt}…` : "";
}

export async function executeSearch(
	config: ResolvedConfig,
	params: SearchParams,
	signal: AbortSignal | undefined,
	overrides: SearchOverrides = {},
	sessionId?: string,
): Promise<AgentToolResult<SearchDetails>> {
	signal?.throwIfAborted();
	const query = params.query.trim();
	if (!query) throw new Error("Search query must not be empty");
	const providerId = resolveProviderId(config.provider);
	const apiKey = resolveApiKey(providerId, config.apiKeys);
	const http =
		overrides.http ??
		createHttpClient({
			timeoutMs: config.timeoutMs,
			userAgent: config.userAgent,
		});
	const provider =
		overrides.provider ?? createSearchProvider(providerId, { http, apiKey });
	const maxResults = clampMaxResults(params.max_results, config);

	const sources = await provider.search({ query, maxResults, signal });
	signal?.throwIfAborted();
	const results = distinctSources(sources, maxResults);

	const header = `${config.tools.web_search.name}: ${results.length} results (provider: ${providerId}, max_results: ${maxResults})`;
	const body =
		results.length === 0
			? "No results returned."
			: results
					.map((item, index) =>
						[
							`${index + 1}. ${item.title}`,
							`   ${item.url}`,
							...(item.snippet ? [`   ${item.snippet}`] : []),
						].join("\n"),
					)
					.join("\n\n");

	const fullText = `${header}\n\n${body}`;
	const envelope = await finalizeContent(fullText, {
		...config.context,
		onOverflow: (limits) => fitCitations(header, results, limits),
		spillRoot: config.spillRoot,
		sessionId,
		fileStem: "web-search",
	});
	return buildToolResult(envelope.content, {
		provider: providerId,
		query,
		count: results.length,
		results,
		truncated: envelope.truncated,
		...(envelope.fullOutputPath
			? { fullOutputPath: envelope.fullOutputPath }
			: {}),
	});
}

/** schema 独立成函数：返回类型要用 `Static<typeof ...>`，函数签名引用不到函数体内的变量。 */
function buildParameters(config: ResolvedConfig) {
	return Type.Object(
		{
			query: Type.String(),
			max_results: Type.Optional(
				Type.Integer({
					description: `Clamped to 1-${config.search.maxResultsLimit}. Default ${config.search.defaultMaxResults}.`,
				}),
			),
		},
		{ additionalProperties: false },
	);
}

type SearchParameters = ReturnType<typeof buildParameters>;

export function createSearchTool(
	config: ResolvedConfig,
	overrides: SearchOverrides = {},
): ToolDefinition<SearchParameters, SearchDetails> {
	const parameters = buildParameters(config);
	const guidance = config.guidance.web_search ?? {};
	// 默认 guidelines 前缀取配置的工具名，改名后提示词仍指向真实工具；description 保持英文（tool_search 的 BM25 只索引 a-z0-9）
	const toolName = config.tools.web_search.name;
	const guidanceFields = {
		// 默认不发：这一行与 guidelines 重复，pi 把 undefined 与 "" 都归一化成不发
		promptSnippet: guidance.promptSnippet,
		promptGuidelines: guidance.promptGuidelines ?? [
			`${toolName}: Verify facts or look up current information.`,
			`${toolName}: Cite sources as "Sources:" with [Title](URL) links.`,
		],
	};

	return {
		name: toolName,
		label: "Web Search",
		description:
			guidance.description ??
			"Search the web. Return titles, URLs and snippets.",
		parameters,
		...guidanceFields,
		renderCall: renderSearchCall,
		renderResult: renderSearchResult,
		async execute(
			_toolCallId,
			params: Static<typeof parameters>,
			signal,
			_onUpdate,
			ctx,
		) {
			return executeSearch(
				config,
				params,
				signal,
				overrides,
				ctx.sessionManager.getSessionId(),
			);
		},
	};
}
