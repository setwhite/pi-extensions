import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type ContextUsage,
	type ExtensionAPI,
	type ExtensionContext,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import type { PreparedCompaction } from "../../src/index.ts";
import type { PrewarmStream } from "../../src/prewarm/index.ts";
import { temporaryDir } from "../temporary-dir.ts";

type Message = Parameters<SessionManager["appendMessage"]>[0];

export const USAGE = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

type Spec =
	| { kind: "user"; tokens: number }
	| {
			kind: "assistant";
			tokens: number;
			thinking?: string;
			thinkingSignature?: string;
			toolCall?: string | readonly string[];
			toolCallInput?: {
				id: string;
				name: string;
				arguments: Record<string, unknown>;
			};
	  }
	| {
			kind: "tool";
			tokens: number;
			toolCallId: string;
			toolName?: string;
			fill?: string;
			isError?: boolean;
	  };

function user(text: string): Message {
	return { role: "user", content: text, timestamp: 1 } as Message;
}

function assistant(spec: Extract<Spec, { kind: "assistant" }>): Message {
	const content: unknown[] = [];
	if (spec.thinking !== undefined) {
		content.push({
			type: "thinking",
			thinking: spec.thinking,
			...(spec.thinkingSignature
				? { thinkingSignature: spec.thinkingSignature }
				: {}),
		});
	}
	if (spec.tokens > 0)
		content.push({ type: "text", text: "x".repeat(spec.tokens * 4) });
	if (spec.toolCallInput) {
		content.push({
			type: "toolCall",
			id: spec.toolCallInput.id,
			name: spec.toolCallInput.name,
			arguments: spec.toolCallInput.arguments,
		});
	}
	const calls =
		typeof spec.toolCall === "string" ? [spec.toolCall] : (spec.toolCall ?? []);
	for (const id of calls) {
		content.push({
			type: "toolCall",
			id,
			name: "bash",
			arguments: { command: "pnpm test" },
		});
	}
	const hasTools = calls.length > 0 || spec.toolCallInput !== undefined;
	return {
		role: "assistant",
		content,
		api: "anthropic-messages",
		provider: "fake",
		model: "model",
		usage: USAGE,
		stopReason: hasTools ? "toolUse" : "stop",
		timestamp: 1,
	} as Message;
}

function toolResult(spec: Extract<Spec, { kind: "tool" }>): Message {
	return {
		role: "toolResult",
		toolCallId: spec.toolCallId,
		toolName: spec.toolName ?? "bash",
		content: [
			{ type: "text", text: (spec.fill ?? "y").repeat(spec.tokens * 4) },
		],
		isError: spec.isError ?? false,
		timestamp: 1,
	} as Message;
}

export function append(
	manager: SessionManager,
	specs: readonly Spec[],
): string[] {
	return specs.map((spec) => {
		if (spec.kind === "user")
			return manager.appendMessage(user("u".repeat(spec.tokens * 4)));
		if (spec.kind === "assistant")
			return manager.appendMessage(assistant(spec));
		return manager.appendMessage(toolResult(spec));
	});
}

type Handler = (
	event: Record<string, unknown> & { type: string },
	ctx: ExtensionContext,
) => unknown;

export interface Host {
	api: ExtensionAPI;
	records: Parameters<ExtensionAPI["appendUsage"]>[0][];
	notifications: { message: string; type?: string }[];
	progress: string[];
	usage: ContextUsage;
	fire(event: string, payload?: Record<string, unknown>): Promise<unknown[]>;
}

type HostOptions = {
	tokens?: number;
	stream?: PrewarmStream;
	signal?: AbortSignal;
};

export function hostOf(
	manager: SessionManager,
	options: HostOptions = {},
): Host {
	const tokens = options.tokens ?? 1_500;
	const contextWindow = 2_000;
	const usage: ContextUsage = {
		tokens,
		contextWindow,
		percent: (tokens / contextWindow) * 100,
	};
	const handlers = new Map<string, Handler[]>();
	const records: Host["records"] = [];
	const notifications: Host["notifications"] = [];
	const progress: string[] = [];
	const api = {
		on(event: string, handler: Handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
			return () => undefined;
		},
		appendUsage(record: Host["records"][number]) {
			records.push(record);
		},
	} as unknown as ExtensionAPI;
	const ctx = {
		mode: "tui",
		hasUI: false,
		cwd: "/work",
		ui: {
			notify(message: string, type?: string) {
				if (type === "info" && message.startsWith("Compact · "))
					progress.push(message);
				else notifications.push({ message, type });
			},
			onTerminalInput: () => () => {},
			setStatus() {
				throw new Error("Compact must not write to the footer");
			},
		},
		sessionManager: manager,
		model: { contextWindow: usage.contextWindow },
		modelRegistry: { streamSimple: options.stream },
		signal: options.signal,
		getContextUsage: () => usage,
	} as unknown as ExtensionContext;
	return {
		api,
		records,
		notifications,
		progress,
		usage,
		async fire(event, payload = {}) {
			const results: unknown[] = [];
			for (const handler of handlers.get(event) ?? []) {
				results.push(
					await handler({ type: event, entries: [], ...payload }, ctx),
				);
			}
			return results;
		},
	};
}

export async function setup(
	options: HostOptions & {
		hotZone?: number;
		logLevel?: "silent" | "warn" | "debug";
		minPageTokens?: number;
		pageDirParts?: readonly string[];
		retentionDays?: number;
		prewarm?: {
			leadTokens?: number;
			retries?: number;
			backoffMs?: number;
			waitMs?: number;
		};
		index?: { budgetTokens?: number };
		tools?: Record<string, unknown>;
		ui?: { notices?: boolean };
	} = {},
): Promise<{
	manager: SessionManager;
	host: Host;
	configPath: string;
	pagesDir: string;
}> {
	const dir = await temporaryDir();
	const pagesDir = join(dir, "pages", ...(options.pageDirParts ?? []));
	const configPath = join(dir, "config.json");
	await writeFile(
		configPath,
		JSON.stringify({
			watermark: { tokens: 1_000, reserveTokens: 0 },
			hotZone: { tokens: options.hotZone ?? 800, maxToolResultTokens: 200 },
			pages: {
				dir: pagesDir,
				retentionDays: options.retentionDays,
				...(options.minPageTokens === undefined
					? {}
					: { minTokens: options.minPageTokens }),
			},
			compaction: { maxSkips: 3 },
			...(options.prewarm === undefined ? {} : { prewarm: options.prewarm }),
			...(options.index === undefined ? {} : { index: options.index }),
			...(options.tools === undefined ? {} : { tools: options.tools }),
			...(options.ui === undefined ? {} : { ui: options.ui }),
			log: { level: options.logLevel ?? "warn" },
		}),
		"utf8",
	);
	const manager = SessionManager.create("/work", join(dir, "sessions"));
	const host = hostOf(manager, options);
	return { manager, host, configPath, pagesDir };
}

export function prepared(
	pagesDir: string,
	overrides: Partial<PreparedCompaction> = {},
): PreparedCompaction {
	const page = {
		number: 1,
		from: 1,
		to: 2,
		task: "实现落地",
		path: join(pagesDir, "p001-t1-2-abcd1234.md"),
	};
	return {
		pages: [page],
		groups: [
			{
				from: 1,
				to: 1,
				topic: "实现落地",
				pointers: [{ when: "页文件怎么写", path: page.path }],
			},
		],
		usage: { provider: "fake", model: "model", usage: USAGE, note: "prewarm" },
		...overrides,
	};
}
