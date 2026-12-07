import type {
	ExtensionAPI,
	ExtensionCommandContext,
	ExtensionContext,
	RegisteredCommand,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { HostRegistrar } from "../../src/extension/host.ts";

type AnyEvent = Record<string, unknown> & { type: string };
type Handler = (event: AnyEvent, ctx: ExtensionContext) => unknown;
type CommandOptions = Omit<RegisteredCommand, "name" | "sourceInfo">;

export interface FakeUsage {
	tokens: number | null;
	contextWindow: number;
}

export interface FakeHostOptions {
	sessionId?: string;
	cwd?: string;
	usage?: FakeUsage;
	prompt?: string;
	/** modelRegistry 替身：注入后走真实 askViaRegistry 桥接。 */
	registry?: unknown;
	branch?: SessionEntry[];
}

export interface FakeHost {
	host: HostRegistrar;
	events: string[];
	notifications: { message: string; type: string | undefined }[];
	usageRecords: Parameters<ExtensionAPI["appendUsage"]>[0][];
	commands: Map<string, CommandOptions>;
	tools: unknown[];
	branch: SessionEntry[];
	promptReads: number;
	compactCalls: { customInstructions?: string }[];
	compactionResults: unknown[];
	setBranch(entries: SessionEntry[]): void;
	setUsage(usage: FakeUsage | undefined): void;
	fire(event: string, payload?: Record<string, unknown>): Promise<unknown[]>;
	runCommand(name: string, args?: string): Promise<void>;
	/** 等 compact() 拉起的那次 session_before_compact 跑完。 */
	settled(): Promise<void>;
	ctx: ExtensionContext;
}

/**
 * fake pi API：只实现本扩展接的四个面（on、registerCommand、appendUsage、registerTool），
 * ctx 只实现被测代码真正调用的方法，其余靠 cast 补足宿主类型。
 */
export function fakeHost(options: FakeHostOptions = {}): FakeHost {
	const handlers = new Map<string, Handler[]>();
	const events: string[] = [];
	const notifications: FakeHost["notifications"] = [];
	const usageRecords: FakeHost["usageRecords"] = [];
	const commands = new Map<string, CommandOptions>();
	const tools: unknown[] = [];
	const compactCalls: FakeHost["compactCalls"] = [];
	const compactionResults: unknown[] = [];
	const sessionId = options.sessionId ?? "session-1";
	let branch = options.branch ?? [];
	let usage = options.usage;
	let promptReads = 0;
	const pending: Promise<unknown>[] = [];

	async function fire(
		event: string,
		payload: Record<string, unknown> = {},
	): Promise<unknown[]> {
		const results: unknown[] = [];
		for (const handler of handlers.get(event) ?? []) {
			results.push(await handler({ type: event, ...payload }, ctx));
		}
		return results;
	}

	const ctx = {
		cwd: options.cwd ?? "/work",
		ui: {
			notify(message: string, type?: "info" | "warning" | "error") {
				notifications.push({ message, type });
			},
		},
		sessionManager: {
			getSessionId: () => sessionId,
			getBranch: () => branch,
		},
		modelRegistry: options.registry ?? {},
		getContextUsage: () => usage,
		signal: undefined,
		getSystemPrompt: () => {
			promptReads += 1;
			return options.prompt ?? "system prompt";
		},
		compact(compactOptions?: { customInstructions?: string }) {
			compactCalls.push(compactOptions ?? {});
			const signal = new AbortController().signal;
			pending.push(
				fire("session_before_compact", {
					preparation: {
						firstKeptEntryId: branch[0]?.id ?? "e0",
						tokensBefore: usage?.tokens ?? 0,
					},
					customInstructions: compactOptions?.customInstructions,
					reason: "manual",
					willRetry: false,
					signal,
				}).then((results) => {
					compactionResults.push(...results);
					return results;
				}),
			);
		},
	} as unknown as ExtensionCommandContext;

	const registrar = {
		on: ((event: string, handler: Handler) => {
			events.push(event);
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
			return () => undefined;
		}) as unknown as ExtensionAPI["on"],
		registerCommand: ((name: string, commandOptions: CommandOptions) => {
			commands.set(name, commandOptions);
		}) as unknown as ExtensionAPI["registerCommand"],
		appendUsage: ((record: FakeHost["usageRecords"][number]) => {
			usageRecords.push(record);
		}) as unknown as ExtensionAPI["appendUsage"],
		registerTool: (tool: unknown) => {
			tools.push(tool);
		},
	} as unknown as HostRegistrar;

	return {
		host: registrar,
		events,
		notifications,
		usageRecords,
		commands,
		tools,
		get branch() {
			return branch;
		},
		get promptReads() {
			return promptReads;
		},
		compactCalls,
		compactionResults,
		ctx: ctx as unknown as ExtensionContext,
		setBranch(entries) {
			branch = entries;
		},
		setUsage(next) {
			usage = next;
		},
		fire,
		async runCommand(name, args = "") {
			const command = commands.get(name);
			if (command === undefined) throw new Error(`no command ${name}`);
			await command.handler(args, ctx);
		},
		async settled() {
			while (pending.length > 0) await Promise.all(pending.splice(0));
		},
	};
}
