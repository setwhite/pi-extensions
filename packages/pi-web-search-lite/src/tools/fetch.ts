/** web_fetch 工具：SSRF 检查 → GitHub handler → 提取器链（或 raw 直取），统一来源标注与截断。 */

import { type TSchema, Type } from "typebox";
import type { ExtractorId, ResolvedConfig } from "../config/index.ts";
import {
	type ExtractedPage,
	type Extractor,
	extractWithChain,
} from "../extractors/index.ts";
import { type GhExecutor, runPageHandlers } from "../handlers/index.ts";
import { createHttpClient, type HttpClient } from "../http/index.ts";
import { assertPublicUrl } from "../ssrf/index.ts";
import {
	MAX_TERM_LENGTH,
	MAX_TERMS,
	matchTerms,
	passages,
} from "./passages.ts";
import { renderFetchCall, renderFetchResult } from "./render.ts";
import {
	type AgentToolResult,
	buildToolResult,
	finalizeContent,
	type InlineLimits,
	type ToolDefinition,
} from "./result.ts";
import { outline } from "./sections.ts";

export interface FetchParams {
	url: string;
	raw?: boolean;
	match?: string[];
}

export interface FetchOverrides {
	http?: HttpClient;
	/** 测试注入；缺省真跑 gh。 */
	execGh?: GhExecutor;
	/** 测试注入；缺省用内置 EXTRACTORS。 */
	extractors?: Record<ExtractorId, Extractor>;
}

export type FetchSource = "github" | ExtractorId | "raw";

export interface FetchDetails {
	url: string;
	title: string;
	source: FetchSource;
	mode: "extract" | "raw";
	/** 提取正文的字符数（截断前）。 */
	chars: number;
	/** 模型实际收到的字符数，含头部、选段与截断提示。 */
	visibleChars: number;
	truncated: boolean;
	fullOutputPath?: string;
	/** handler 命中但未接管时的原因（透明顺延，不是静默降级）。 */
	handlerSkips: string[];
	/** 命中的 handler 只改写了 URL 时的原 URL（如 reddit → redlib）。 */
	rewrittenFrom?: string;
}

export async function executeFetch(
	config: ResolvedConfig,
	params: FetchParams,
	signal: AbortSignal | undefined,
	overrides: FetchOverrides = {},
	sessionId?: string,
): Promise<AgentToolResult<FetchDetails>> {
	const target = assertPublicUrl(params.url);
	const terms = matchTerms(params.match, params.raw);
	const http =
		overrides.http ??
		createHttpClient({
			timeoutMs: config.timeoutMs,
			userAgent: config.userAgent,
		});
	const maxCharsPerPage = config.fetch.maxCharsPerPage;

	if (params.raw === true) {
		if (!config.fetch.allowRaw) {
			throw new Error(
				"raw mode is disabled: set fetch.allowRaw to true in the config file, or omit the raw argument.",
			);
		}
		const response = await http.fetchText(target.toString(), { signal });
		const rawHeader = [
			`Raw content (${response.contentType ?? "unknown type"}, ${response.text.length} chars)`,
			`Source: ${response.url}`,
		].join("\n");
		const text = `${rawHeader}\n\n${response.text}`;
		const envelope = await finalizeContent(text, {
			...config.context,
			spillRoot: config.spillRoot,
			sessionId,
			fileStem: "web-fetch",
		});
		return buildToolResult(envelope.content, {
			url: response.url,
			title: response.url,
			source: "raw",
			mode: "raw",
			chars: response.text.length,
			visibleChars: envelope.content.length,
			truncated: envelope.truncated,
			handlerSkips: [],
			...(envelope.fullOutputPath
				? { fullOutputPath: envelope.fullOutputPath }
				: {}),
		});
	}

	const handlerRun = await runPageHandlers(target, {
		github: config.handlers.github,
		reddit: config.handlers.reddit,
		signal,
		execGh: overrides.execGh,
	});
	const handlerSkips = handlerRun.skips.map(
		(skip) => `${skip.handler} handler skipped: ${skip.reason}`,
	);
	// 只改 URL 的 handler（reddit → redlib）交出目标地址；改写后的地址重跑一遍 SSRF 检查
	const chainTarget = handlerRun.rewrite
		? assertPublicUrl(handlerRun.rewrite.url)
		: target;
	const rewrittenFrom = handlerRun.rewrite?.from;

	let page: {
		url: string;
		title: string;
		content: string;
		fullContent?: string;
		source: FetchSource;
		truncated: boolean;
	};
	if (handlerRun.result) {
		page = {
			url: handlerRun.result.url,
			title: handlerRun.result.title,
			content: handlerRun.result.content,
			fullContent: handlerRun.result.fullContent,
			source: handlerRun.result.handler as FetchSource,
			truncated: handlerRun.result.truncated,
		};
	} else {
		const extracted: ExtractedPage = await extractWithChain(
			chainTarget.toString(),
			config.fetch.extractors,
			{
				http,
				apiKeys: config.apiKeys,
				minChars: config.fetch.minChars,
				maxCharsPerPage,
				signal,
			},
			overrides.extractors,
		);
		page = {
			url: extracted.url,
			title: extracted.title ?? extracted.url,
			content: extracted.content,
			fullContent: extracted.fullContent,
			source: extracted.extractor,
			truncated: extracted.truncated,
		};
	}

	const header = [
		`# ${page.title}`,
		`Source: ${page.url}`,
		...(rewrittenFrom ? [`Rewritten from: ${rewrittenFrom}`] : []),
		`Extracted by: ${page.source === "github" ? "GitHub handler" : `extractor ${page.source}`}`,
		...(handlerSkips.length > 0
			? ["", ...handlerSkips.map((line) => `> ${line}`)]
			: []),
	].join("\n");

	const original = page.fullContent ?? page.content;
	const withHeader = (body: string) => `${header}\n\n${body}`;
	const pageBudget =
		page.source === "github"
			? config.handlers.github.maxChars
			: maxCharsPerPage;
	const prefix = withHeader("");
	const lineOffset = prefix.split("\n").length - 1;
	const bodyLimits = (limits: InlineLimits) => ({
		maxBytes: limits.maxBytes - Buffer.byteLength(prefix),
		maxLines: limits.maxLines - lineOffset,
	});
	const envelope = await finalizeContent(withHeader(page.content), {
		...config.context,
		fullText:
			page.fullContent === undefined ? undefined : withHeader(page.fullContent),
		selection: terms
			? (limits) =>
					withHeader(
						passages(
							original,
							terms,
							pageBudget,
							limits && bodyLimits(limits),
							limits && config.context.spillToFile ? lineOffset : undefined,
						),
					)
			: undefined,
		onOverflow: (limits, saved) => {
			if (!saved) return;
			const view = outline(original, lineOffset, bodyLimits(limits));
			if (view && view.length <= pageBudget) return withHeader(view);
		},
		spillRoot: config.spillRoot,
		sessionId,
		fileStem: "web-fetch",
	});
	return buildToolResult(envelope.content, {
		url: page.url,
		title: page.title,
		source: page.source,
		mode: "extract",
		chars: original.length,
		visibleChars: envelope.content.length,
		truncated: page.truncated || envelope.truncated,
		handlerSkips,
		...(rewrittenFrom ? { rewrittenFrom } : {}),
		...(envelope.fullOutputPath
			? { fullOutputPath: envelope.fullOutputPath }
			: {}),
	});
}

export function createFetchTool(
	config: ResolvedConfig,
	overrides: FetchOverrides = {},
): ToolDefinition<TSchema, FetchDetails> {
	const properties: Record<string, TSchema> = {
		match: Type.Optional(
			Type.Array(Type.String({ minLength: 1, maxLength: MAX_TERM_LENGTH }), {
				minItems: 1,
				maxItems: MAX_TERMS,
				description: `For specific facts, pass words likely to appear in the page, in its language. Returns the passages around them, not every hit.${config.fetch.allowRaw ? " Incompatible with raw." : ""}`,
			}),
		),
		url: Type.String({
			description: "HTTP(S) only. Reject private and loopback addresses.",
		}),
	};
	if (config.fetch.allowRaw) {
		// 必须包 Optional：否则 typebox 把它列进 required，模型会以为 raw 是必填
		properties.raw = Type.Optional(
			Type.Boolean({
				description:
					"Skip extraction and return the response body. Default false.",
			}),
		);
	}
	const guidance = config.guidance.web_fetch ?? {};
	// 默认 guidelines 前缀与跨工具引用都取配置的工具名，改名后不失效；description 保持英文
	const toolName = config.tools.web_fetch.name;
	const searchToolName = config.tools.web_search.name;
	const guidanceFields = {
		// 默认不发：这一行与 guidelines 重复，pi 把 undefined 与 "" 都归一化成不发
		promptSnippet: guidance.promptSnippet,
		promptGuidelines: guidance.promptGuidelines ?? [
			`${toolName}: Open a source URL from ${searchToolName} when snippets are not enough.`,
		],
	};

	return {
		name: toolName,
		label: "Web Fetch",
		description:
			guidance.description ??
			"Extract readable content from a URL. Long output may be truncated.",
		parameters: Type.Object(properties, { additionalProperties: false }),
		...guidanceFields,
		renderCall: renderFetchCall,
		renderResult: renderFetchResult,
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			return executeFetch(
				config,
				params as FetchParams,
				signal,
				overrides,
				ctx.sessionManager.getSessionId(),
			);
		},
	};
}
