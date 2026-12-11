import { existsSync } from "node:fs";
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	rmdir,
	stat,
	utimes,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
	type AgentBeforeSettleEventResult,
	type ContextUsage,
	type ExtensionAPI,
	type ExtensionContext,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWiring, type PreparedCompaction } from "../src/index.ts";
import { pagePathFor } from "../src/pages/index.ts";
import type { PrewarmStream } from "../src/prewarm/index.ts";

vi.mock(import("node:fs/promises"), { spy: true });

type Message = Parameters<SessionManager["appendMessage"]>[0];

const USAGE = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

type Spec =
	| { kind: "user"; tokens: number }
	| { kind: "assistant"; tokens: number; toolCall?: string | readonly string[] }
	| {
			kind: "tool";
			tokens: number;
			toolCallId: string;
			toolName?: string;
	  };

function user(text: string): Message {
	return { role: "user", content: text, timestamp: 1 } as Message;
}

function assistant(spec: Extract<Spec, { kind: "assistant" }>): Message {
	const content: unknown[] = [];
	if (spec.tokens > 0)
		content.push({ type: "text", text: "x".repeat(spec.tokens * 4) });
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
	return {
		role: "assistant",
		content,
		api: "anthropic-messages",
		provider: "fake",
		model: "model",
		usage: USAGE,
		stopReason: calls.length === 0 ? "stop" : "toolUse",
		timestamp: 1,
	} as Message;
}

function toolResult(spec: Extract<Spec, { kind: "tool" }>): Message {
	return {
		role: "toolResult",
		toolCallId: spec.toolCallId,
		toolName: spec.toolName ?? "bash",
		content: [{ type: "text", text: "y".repeat(spec.tokens * 4) }],
		isError: false,
		timestamp: 1,
	} as Message;
}

function append(manager: SessionManager, specs: readonly Spec[]): string[] {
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

interface Host {
	api: ExtensionAPI;
	ctx: ExtensionContext;
	records: Parameters<ExtensionAPI["appendUsage"]>[0][];
	notifications: { message: string; type?: string }[];
	statuses: Map<string, string | undefined>;
	fire(event: string, payload?: Record<string, unknown>): Promise<unknown[]>;
}

function hostOf(
	manager: SessionManager,
	usage: ContextUsage,
	options: { stream?: PrewarmStream; signal?: AbortSignal } = {},
): Host {
	const handlers = new Map<string, Handler[]>();
	const records: Host["records"] = [];
	const notifications: Host["notifications"] = [];
	const statuses: Host["statuses"] = new Map();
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
				notifications.push({ message, type });
			},
			setStatus(key: string, text: string | undefined) {
				statuses.set(key, text);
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
		ctx,
		records,
		notifications,
		statuses,
		async fire(event, payload = {}) {
			const results: unknown[] = [];
			for (const handler of handlers.get(event) ?? []) {
				results.push(await handler({ type: event, ...payload }, ctx));
			}
			return results;
		},
	};
}

const temps: string[] = [];

async function temporaryDir(prefix: string): Promise<string> {
	const directory = await mkdtemp(
		join(tmpdir(), `pi-download-more-ram-${prefix}-`),
	);
	temps.push(directory);
	return directory;
}

async function setup(
	options: {
		hotZone?: number;
		logLevel?: "silent" | "warn" | "debug";
		minPageTokens?: number;
		pageDirParts?: readonly string[];
		retentionDays?: number;
		prewarm?: { retries?: number; backoffMs?: number; waitMs?: number };
		index?: { budgetTokens?: number };
		signal?: AbortSignal;
	} = {},
): Promise<{
	manager: SessionManager;
	host: Host;
	configPath: string;
	pagesDir: string;
}> {
	const dir = await temporaryDir("boundary");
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
			log: { level: options.logLevel ?? "warn" },
		}),
		"utf8",
	);
	const manager = SessionManager.create("/work", join(dir, "sessions"));
	const host = hostOf(
		manager,
		{ tokens: 1_500, contextWindow: 2_000, percent: 75 },
		{ signal: options.signal },
	);
	return { manager, host, configPath, pagesDir };
}

function prepared(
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

afterEach(async () => {
	for (const directory of temps.splice(0)) {
		await rm(directory, { recursive: true, force: true });
	}
});

describe("agent_before_settle", () => {
	it("changes nothing below the watermark", async () => {
		const { manager, configPath } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 20 },
			{ kind: "assistant", tokens: 20 },
		]);
		const host = hostOf(manager, {
			tokens: 100,
			contextWindow: 2_000,
			percent: 5,
		});
		let preparedCalls = 0;
		createWiring({
			configPath,
			prepared: () => {
				preparedCalls += 1;
				return undefined;
			},
		})(host.api);

		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toEqual([undefined]);
		expect(preparedCalls).toBe(0);
		expect(host.records).toHaveLength(0);
		expect(manager.getBranch().map((entry) => entry.id)).toEqual(ids);
	});

	it.each(["debug", "warn"] as const)(
		"reports a skipped projection source only at debug level (%s)",
		async (logLevel) => {
			const { manager, host, configPath, pagesDir } = await setup({ logLevel });
			append(manager, [
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
			]);
			const projection = manager.buildSessionProjection();
			const first = projection.entries[0];
			if (first === undefined) throw new Error("missing projected entry");
			vi.spyOn(manager, "buildSessionProjection").mockReturnValueOnce({
				...projection,
				entries: [
					...projection.entries,
					{ ...first, sourceEntry: { ...first.sourceEntry, id: "missing" } },
				],
			});
			createWiring({ configPath, prepared: () => prepared(pagesDir) })(
				host.api,
			);

			await host.fire("agent_before_settle", { outcome: "completed" });

			expect(host.notifications).toEqual(
				logLevel === "debug"
					? [
							{
								type: "info",
								message:
									"pi-download-more-ram: projection entries skipped for missing branch index: 1",
							},
						]
					: [],
			);
		},
	);

	it("submits one compaction with the hot-zone head, directory, details and usage", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(result?.entries).toHaveLength(1);
		const compaction = result?.entries?.[0];
		expect(compaction).toMatchObject({
			type: "compaction",
			firstKeptEntryId: ids[2],
			details: {
				kind: "pi-download-more-ram",
				version: 1,
			},
		});
		expect(compaction?.type).toBe("compaction");
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		expect(compaction.summary.startsWith("## Pages")).toBe(true);
		expect(compaction.summary).toContain("页文件怎么写");
		expect(compaction.usage).toEqual(USAGE);
		expect(host.records).toEqual([]);
	});

	it("replaces an oversized hot-zone tool result with one pointer and writes its page", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(result?.entries).toHaveLength(2);
		const edit = result?.entries?.[0];
		expect(edit).toMatchObject({
			type: "context_edit",
			targetId: ids[4],
		});
		if (edit?.type !== "context_edit" || edit.replacement === null) {
			throw new Error("missing context edit");
		}
		const text = edit.replacement.content;
		expect(Array.isArray(text)).toBe(true);
		const pointer = Array.isArray(text) ? text[0] : undefined;
		expect(pointer).toMatchObject({ type: "text" });
		if (pointer?.type !== "text") throw new Error("missing pointer text");
		expect(pointer.text).toContain("When checking pnpm test, read `");
		expect(pointer.text).toContain("/");
		expect(pointer.text).not.toContain("\\");
		const path = /read `([^`]+)`/.exec(pointer.text)?.[1];
		expect(path).toBeDefined();
		expect(existsSync(path ?? "")).toBe(true);
		expect(await readFile(path ?? "", "utf8")).toContain("y".repeat(40));
	});

	it("shrinks the hot zone when a pointer in the actual pages directory would exceed the watermark", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 1_500,
			pageDirParts: [
				"long-directory".repeat(10),
				"another-directory".repeat(10),
			],
		});
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 850 },
		]);
		const path = await pagePathFor(
			{
				number: 2,
				from: 3,
				to: 5,
				task: "",
				turns: [],
				tokens: 300,
				bytes: 1_200,
			},
			{
				dir: pagesDir,
				sessionId: manager.getSessionId(),
				branchLeafId: ids[4] ?? "",
			},
		);
		const artifact = prepared(pagesDir, {
			pages: [{ number: 2, from: 3, to: 5, task: "", path }],
			summary: "summary",
		});
		createWiring({ configPath, prepared: () => artifact })(host.api);

		const [result] = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toMatchObject({
			entries: [{ type: "compaction", firstKeptEntryId: ids[5] }],
		});
	});

	it("continues page numbers after a compaction moves the leaf", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [first] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];
		const edit = first?.entries?.find((entry) => entry.type === "context_edit");
		const compaction = first?.entries?.find(
			(entry) => entry.type === "compaction",
		);
		if (edit?.type !== "context_edit" || compaction?.type !== "compaction") {
			throw new Error("missing first draft");
		}
		manager.appendContextEdit(edit.targetId, edit.replacement);
		manager.appendCompaction(
			compaction.summary,
			compaction.firstKeptEntryId,
			1_000,
			compaction.details,
			true,
			compaction.usage,
		);

		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-2" },
			{ kind: "tool", tokens: 300, toolCallId: "call-2" },
			{ kind: "assistant", tokens: 100 },
		]);
		const [second] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];
		const secondEdit = second?.entries?.find(
			(entry) => entry.type === "context_edit",
		);
		if (
			secondEdit?.type !== "context_edit" ||
			secondEdit.replacement === null
		) {
			throw new Error("missing second context edit");
		}
		const text = secondEdit.replacement.content;
		const pointer = Array.isArray(text) ? text[0] : undefined;
		if (pointer?.type !== "text") throw new Error("missing pointer text");
		const path = /read `([^`]+)`/.exec(pointer.text)?.[1];
		expect(basename(path ?? "")).toMatch(/^p003-/);
	});

	it("writes one page per oversized tool result and numbers them in order", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 1_200,
		});
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-2" },
			{ kind: "tool", tokens: 300, toolCallId: "call-2" },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(result?.entries?.map((entry) => entry.type)).toEqual([
			"context_edit",
			"context_edit",
			"compaction",
		]);
		const edits = result?.entries?.filter(
			(entry) => entry.type === "context_edit",
		);
		expect(edits?.map((entry) => entry.targetId)).toEqual([ids[4], ids[8]]);
		const paths = edits?.map((entry) => {
			const content = entry.replacement?.content;
			const pointer = Array.isArray(content) ? content[0] : undefined;
			return pointer?.type === "text"
				? /read `([^`]+)`/.exec(pointer.text)?.[1]
				: undefined;
		});
		expect(paths?.map((path) => basename(path ?? ""))).toEqual([
			expect.stringMatching(/^p002-/),
			expect.stringMatching(/^p003-/),
		]);
	});

	it("does not replace a tool result that already has a context edit", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		manager.appendContextEdit(ids[4] ?? "", {
			content: [{ type: "text", text: "already archived" }],
		});
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(result?.entries?.map((entry) => entry.type)).toEqual(["compaction"]);
	});

	it("prepends the previous summary from this extension to the new groups", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		manager.appendCompaction(
			"## Pages\n- 旧主题\n  When checking 旧, read `/old.md`",
			ids[2] ?? "",
			1_000,
			{
				kind: "pi-download-more-ram",
				version: 1,
				pages: [],
				groups: [
					{
						from: 1,
						to: 1,
						topic: "旧主题",
						pointers: [{ when: "旧", path: "/old.md" }],
					},
				],
			},
			true,
			USAGE,
		);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		const compaction = result?.entries?.[0];
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		expect(
			compaction.summary.startsWith(
				"## Pages\n- 旧主题\n  When checking 旧, read `/old.md`",
			),
		).toBe(true);
		expect(compaction.summary.match(/^## Pages$/gm)).toHaveLength(1);
	});

	it("carries previous pages forward in details.pages", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		const firstArtifact = prepared(pagesDir, {
			pages: [
				{
					number: 1,
					from: 1,
					to: 2,
					task: "第一页",
					path: join(pagesDir, "p001-t1-2-abcd1234.md"),
				},
			],
		});
		createWiring({ configPath, prepared: () => firstArtifact })(host.api);

		const [first] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];
		const compaction = first?.entries?.find(
			(entry) => entry.type === "compaction",
		);
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		manager.appendCompaction(
			compaction.summary,
			compaction.firstKeptEntryId,
			1_000,
			compaction.details,
			true,
			compaction.usage,
		);

		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		const secondArtifact = prepared(pagesDir, {
			pages: [
				{
					number: 2,
					from: 5,
					to: 6,
					task: "第二页",
					path: join(pagesDir, "p002-t5-6-efab5678.md"),
				},
			],
		});
		const secondHost = hostOf(manager, {
			tokens: 1_500,
			contextWindow: 2_000,
			percent: 75,
		});
		createWiring({
			configPath,
			prepared: () => secondArtifact,
		})(secondHost.api);
		const [second] = (await secondHost.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];
		const next = second?.entries?.find((entry) => entry.type === "compaction");
		if (next?.type !== "compaction")
			throw new Error("missing second compaction");
		expect(
			(next.details as { pages: { number: number }[] }).pages.map(
				(page) => page.number,
			),
		).toEqual([1, 2]);
		expect(ids).toHaveLength(4);
	});

	it("skips when no prewarmed directory is ready", async () => {
		const { manager, host, configPath } = await setup();
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => undefined })(host.api);

		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toEqual([undefined]);
	});
});

describe("session_before_compact", () => {
	it("substitutes the native threshold compaction with its own result", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("session_before_compact", {
			reason: "threshold",
			preparation: { tokensBefore: 800 },
			signal: new AbortController().signal,
		})) as [{ cancel?: boolean; compaction?: Record<string, unknown> }];

		expect(result?.cancel).toBeUndefined();
		expect(result?.compaction).toMatchObject({
			firstKeptEntryId: ids[2],
			tokensBefore: 800,
			details: { kind: "pi-download-more-ram" },
		});
		expect(result?.compaction?.usage).toEqual(USAGE);
		expect(host.records).toEqual([]);
	});

	it("takes over manual compaction even below the watermark", async () => {
		const { manager, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 10 },
			{ kind: "assistant", tokens: 10 },
			{ kind: "user", tokens: 10 },
			{ kind: "assistant", tokens: 10 },
		]);
		const low = hostOf(manager, {
			tokens: 100,
			contextWindow: 2_000,
			percent: 5,
		});
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(low.api);

		const [result] = (await low.fire("session_before_compact", {
			reason: "manual",
			preparation: { tokensBefore: 100 },
			signal: new AbortController().signal,
		})) as [{ cancel?: boolean; compaction?: Record<string, unknown> }];

		expect(result?.cancel).toBeUndefined();
		expect(result?.compaction).toMatchObject({
			firstKeptEntryId: ids[2],
		});
	});
});

function prewarmEntries(manager: SessionManager): string[] {
	return append(manager, [
		{ kind: "user", tokens: 100 },
		{ kind: "assistant", tokens: 100 },
		{ kind: "user", tokens: 100 },
		{ kind: "assistant", tokens: 100 },
		{ kind: "user", tokens: 100 },
		{ kind: "assistant", tokens: 100 },
	]);
}

function answer(text: string): ReturnType<PrewarmStream> {
	return {
		result: async () => ({
			role: "assistant",
			content: [{ type: "text", text }],
			api: "anthropic-messages",
			provider: "fake",
			model: "model",
			usage: USAGE,
			stopReason: "stop",
			timestamp: 1,
		}),
	} as unknown as ReturnType<PrewarmStream>;
}

function pendingAnswer(): ReturnType<PrewarmStream> {
	return {
		result: () => new Promise(() => undefined),
	} as unknown as ReturnType<PrewarmStream>;
}

function llmMessages(): Parameters<NonNullable<PrewarmStream>>[1]["messages"] {
	return [{ role: "user", content: "主会话", timestamp: 1 }];
}

function twoDirectoryAnswers(
	first = "p001 First topic",
	second = "p002 Second topic",
): PrewarmStream {
	const hints = [first, second];
	return () => answer(hints.shift() ?? "");
}

async function finishPrewarm(host: Host) {
	await host.fire("turn_end", { context: { llmMessages: llmMessages() } });
	await vi.waitFor(() =>
		expect(host.statuses.get("pi-download-more-ram")).toBeUndefined(),
	);
}

async function twoReadyPrewarms(
	options: {
		budgetTokens?: number;
		minPageTokens?: number;
		stream?: PrewarmStream;
		signal?: AbortSignal;
	} = {},
) {
	const { manager, host, configPath, pagesDir } = await setup({
		hotZone: 300,
		...(options.budgetTokens === undefined
			? {}
			: { index: { budgetTokens: options.budgetTokens } }),
		minPageTokens: options.minPageTokens,
		signal: options.signal,
	});
	prewarmEntries(manager);
	const firstLeaf = manager.getLeafId();
	if (firstLeaf === null) throw new Error("missing first leaf");
	const firstDir = join(
		pagesDir,
		manager.getSessionId().slice(0, 8),
		firstLeaf.slice(0, 8),
	);
	const stream = vi.fn(options.stream ?? twoDirectoryAnswers());
	createWiring({ configPath, prewarm: { stream } })(host.api);

	await finishPrewarm(host);
	append(manager, [
		{ kind: "user", tokens: 100 },
		{ kind: "assistant", tokens: 100 },
	]);
	await finishPrewarm(host);
	expect(stream).toHaveBeenCalledTimes(2);
	expect(existsSync(pagesDir)).toBe(false);
	return { host, pagesDir, firstDir };
}

async function settleCompaction(host: Host) {
	const [result] = (await host.fire("agent_before_settle", {
		outcome: "completed",
	})) as [AgentBeforeSettleEventResult];
	const compaction = result?.entries?.find(
		(entry) => entry.type === "compaction",
	);
	if (compaction?.type !== "compaction") throw new Error("missing compaction");
	return compaction;
}

async function appendSettledCompaction(host: Host, manager: SessionManager) {
	const compaction = await settleCompaction(host);
	manager.appendCompaction(
		compaction.summary,
		compaction.firstKeptEntryId,
		1_500,
		compaction.details,
		true,
		compaction.usage,
	);
	return compaction;
}

describe("prewarm wiring", () => {
	it("keeps parallel tool results in the same cold page as their calls", async () => {
		const { manager, host, configPath } = await setup({
			hotZone: 200,
			minPageTokens: 1,
		});
		append(manager, [
			{ kind: "user", tokens: 10 },
			{ kind: "assistant", tokens: 0, toolCall: ["first", "second"] },
			{ kind: "tool", tokens: 10, toolCallId: "first" },
			{ kind: "tool", tokens: 10, toolCallId: "second" },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		let instruction: unknown;
		const stream: PrewarmStream = (_model, context) => {
			const tail = context.messages.at(-1);
			if (tail?.role === "user") instruction = tail.content;
			return answer("p001 工具输出");
		};
		createWiring({ configPath, prewarm: { stream } })(host.api);

		await host.fire("turn_end", { context: { llmMessages: llmMessages() } });

		expect(instruction).toContain("\np001  t1-4  ");
	});

	it("waits at the boundary and commits the prewarmed directory", async () => {
		const { manager, configPath, pagesDir } = await setup();
		const ids = prewarmEntries(manager);
		const host = hostOf(
			manager,
			{ tokens: 1_500, contextWindow: 2_000, percent: 75 },
			{
				stream: (() =>
					answer("p001 实现落地：页文件怎么写")) as unknown as PrewarmStream,
			},
		);
		createWiring({ configPath })(host.api);

		await host.fire("turn_end", {
			context: { llmMessages: llmMessages() },
			message: { role: "assistant" },
			outcome: "completed",
		});
		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		const compaction = result?.entries?.find(
			(entry) => entry.type === "compaction",
		);
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		expect(compaction.firstKeptEntryId).toBe(ids[2]);
		expect(compaction.summary).toContain("实现落地");
		expect(compaction.summary).toContain("页文件怎么写");
		const details = compaction.details as {
			pages: { path: string }[];
			kind: string;
		};
		expect(details.kind).toBe("pi-download-more-ram");
		expect(details.pages).toHaveLength(1);
		expect(existsSync(details.pages[0]?.path ?? "")).toBe(true);
		expect(await readFile(details.pages[0]?.path ?? "", "utf8")).toContain(
			"## t1  user",
		);
		expect(host.statuses.get("pi-download-more-ram")).toBeUndefined();
		expect(compaction.usage).toEqual(USAGE);
		expect(pagesDir).toContain("pages");
	});

	it.each(["ENOTEMPTY", "EPERM"])(
		"does not cancel a successful commit when cleanup rmdir fails with %s",
		async (code) => {
			const { manager, host, configPath, pagesDir } = await setup({
				retentionDays: 7,
			});
			prewarmEntries(manager);
			const emptyLeaf = join(
				pagesDir,
				manager.getSessionId().slice(0, 8),
				"old-leaf",
			);
			await mkdir(emptyLeaf, { recursive: true });
			const removeDir = vi
				.mocked(rmdir)
				.mockRejectedValueOnce(
					Object.assign(new Error(`rmdir: ${code}`), { code }),
				);
			const stream = (() =>
				answer("p001 实现落地：页文件怎么写")) as unknown as PrewarmStream;
			createWiring({ configPath, prewarm: { stream } })(host.api);

			try {
				await host.fire("turn_end", {
					context: { llmMessages: llmMessages() },
					outcome: "completed",
				});
				const [result] = await host.fire("agent_before_settle", {
					outcome: "completed",
				});
				expect(removeDir).toHaveBeenCalledWith(emptyLeaf);
				expect(result).toMatchObject({
					entries: [{ type: "compaction" }],
				});
				expect(host.notifications).toEqual(
					code === "EPERM"
						? [
								{
									type: "warning",
									message:
										"pi-download-more-ram: page cleanup failed: rmdir: EPERM",
								},
							]
						: [],
				);
			} finally {
				removeDir.mockReset();
			}
		},
	);

	it("reuses the ready artifact and writes its page once at settle", async () => {
		const { manager, configPath, pagesDir } = await setup();
		prewarmEntries(manager);
		let calls = 0;
		const stream = (() => {
			calls += 1;
			return answer("p001 实现落地：页文件怎么写");
		}) as unknown as PrewarmStream;
		const host = hostOf(
			manager,
			{ tokens: 1_500, contextWindow: 2_000, percent: 75 },
			{ stream },
		);
		createWiring({ configPath })(host.api);
		const turn = {
			context: { llmMessages: llmMessages() },
			message: { role: "assistant" },
			outcome: "completed",
		};

		const session = manager.getSessionId().slice(0, 8);
		await host.fire("turn_end", turn);
		await host.fire("turn_end", turn);
		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(calls).toBe(1);
		expect(result?.entries?.some((entry) => entry.type === "compaction")).toBe(
			true,
		);
		const leaf = manager.getLeafId() ?? "";
		const files = await readdir(join(pagesDir, session, leaf));
		expect(files.filter((name) => name.endsWith(".md"))).toHaveLength(1);
	});

	it("commits the pages retained across two completed prewarms", async () => {
		const { host, firstDir } = await twoReadyPrewarms();

		const compaction = await settleCompaction(host);

		const { pages } = compaction.details as {
			pages: { number: number; path: string }[];
		};
		expect(pages.map((page) => page.number)).toEqual([1, 2]);
		expect(dirname(pages[0]?.path ?? "")).toBe(firstDir);
		for (const { path } of pages) {
			expect(compaction.summary).toContain(path.replaceAll("\\", "/"));
		}
		const [first, second] = await Promise.all(
			pages.map(({ path }) => readFile(path, "utf8")),
		);
		expect(first).toContain(`## t1  user\n${"u".repeat(400)}`);
		expect(second).toContain(`## t5  user\n${"u".repeat(400)}`);
	});

	it("writes an inherited pending index at its original path", async () => {
		const firstHint = "首".repeat(60);
		const secondHint = "次".repeat(60);
		const { host, firstDir } = await twoReadyPrewarms({
			budgetTokens: 250,
			minPageTokens: 1,
			stream: twoDirectoryAnswers(
				`p001 ${firstHint}\np002 ${secondHint}`,
				"p003 New page",
			),
		});
		const indexPath = join(firstDir, "index-001.md");

		const compaction = await settleCompaction(host);

		expect(compaction.details).toMatchObject({ indexRef: indexPath });
		expect(compaction.summary).toContain(indexPath.replaceAll("\\", "/"));
		const index = await readFile(indexPath, "utf8");
		expect(index).toContain(firstHint);
		expect(index).toContain(secondHint);
	});

	it("moves pending index rows into the replacement index without writing the superseded file", async () => {
		const { host, pagesDir } = await twoReadyPrewarms({ budgetTokens: 20 });

		const compaction = await settleCompaction(host);

		const { indexRef } = compaction.details as { indexRef: string };
		expect(basename(indexRef)).toBe("index-002.md");
		expect(compaction.summary).toContain(indexRef.replaceAll("\\", "/"));
		const index = await readFile(indexRef, "utf8");
		expect(index.split("\n").filter((line) => line.startsWith("- "))).toEqual([
			"- First topic",
			"- Second topic",
		]);
		expect(index).toContain("When checking First topic, read");
		expect(index).toContain("When checking Second topic, read");
		const files = await readdir(pagesDir, { recursive: true });
		expect(
			files
				.map((path) => basename(path))
				.filter((name) => name.startsWith("index-")),
		).toEqual(["index-002.md"]);
	});

	it.each(["pending", "committed"] as const)(
		"preserves the native summary when moving a %s index again",
		async (state) => {
			const { manager, host, configPath } = await setup({
				hotZone: 300,
				index: { budgetTokens: 20 },
			});
			const nativeSummary = "Native compaction summary\n\n- Keep this finding.";
			const firstKept = prewarmEntries(manager)[2];
			if (firstKept === undefined) throw new Error("missing first kept entry");
			manager.appendCompaction(nativeSummary, firstKept, 1_500);
			const turns = [
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
			] as const;
			append(manager, turns);
			createWiring({
				configPath,
				prewarm: { stream: twoDirectoryAnswers() },
			})(host.api);

			await finishPrewarm(host);
			if (state === "committed") {
				const first = await appendSettledCompaction(host, manager);
				expect(first.summary).toContain("index-001.md");
				expect(first.summary.slice(0, nativeSummary.length)).toBe(
					nativeSummary,
				);
			}
			append(manager, turns);
			await finishPrewarm(host);
			const second = await settleCompaction(host);

			const { indexRef } = second.details as { indexRef: string };
			expect(basename(indexRef)).toBe("index-002.md");
			expect(second.summary).toContain(indexRef.replaceAll("\\", "/"));
			const index = await readFile(indexRef, "utf8");
			expect(index.split("\n").filter((line) => line.startsWith("- "))).toEqual(
				["- First topic", "- Second topic"],
			);
			expect(second.summary.slice(0, nativeSummary.length)).toBe(nativeSummary);
			expect(second.summary.split(nativeSummary)).toHaveLength(2);
		},
	);

	it("keeps every page reachable after reopening even if the model only describes an old page", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 300 });
		prewarmEntries(manager);
		const stream = vi
			.fn<PrewarmStream>()
			.mockImplementationOnce(() =>
				answer("p001 First topic\n> First page -> p001"),
			)
			.mockImplementation(() =>
				answer("p001 Duplicate old topic\n> Old page -> p001"),
			);
		createWiring({ configPath, prewarm: { stream } })(host.api);

		await finishPrewarm(host);
		const first = await appendSettledCompaction(host, manager);
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		await finishPrewarm(host);
		await appendSettledCompaction(host, manager);

		const sessionFile = manager.getSessionFile();
		if (sessionFile === undefined) throw new Error("missing session file");
		const latest = SessionManager.open(sessionFile)
			.getBranch()
			.findLast((entry) => entry.type === "compaction");
		if (latest === undefined) throw new Error("missing reopened compaction");
		const { pages } = latest.details as {
			pages: { number: number; path: string }[];
		};
		expect(pages.map((page) => page.number)).toEqual([1, 2]);
		expect(latest.summary.startsWith(first.summary)).toBe(true);
		const paths = Array.from(
			latest.summary.matchAll(/read \x60([^\x60]+)\x60/g),
			(match) => match[1],
		);
		expect(paths).toEqual(pages.map((page) => page.path.replaceAll("\\", "/")));
		const contents = await Promise.all(
			pages.map((page) => readFile(page.path, "utf8")),
		);
		expect(contents[0]).toContain("## t1  user");
		expect(contents[1]).toContain("## t5  user");

		const tail = stream.mock.calls[1]?.[1].messages.at(-1);
		expect(tail?.role === "user" ? tail.content : undefined).toContain(
			"\np002  ",
		);
		expect(tail?.role === "user" ? tail.content : undefined).not.toContain(
			"\np001  ",
		);
	});

	it("does not submit an already committed page again on the next prewarm", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 300 });
		prewarmEntries(manager);
		createWiring({
			configPath,
			prewarm: { stream: twoDirectoryAnswers() },
		})(host.api);

		await finishPrewarm(host);
		const first = await appendSettledCompaction(host, manager);
		const { pages } = first.details as { pages: { path: string }[] };
		const firstPage = pages[0]?.path;
		if (firstPage === undefined) throw new Error("missing first page");
		await rm(firstPage);

		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		await finishPrewarm(host);
		const second = await settleCompaction(host);

		expect(second.summary).toContain("Second topic");
		expect(existsSync(firstPage)).toBe(false);
	});

	it.each([undefined, 7])(
		"cleans an old referenced page only with explicit retention (retentionDays=%s)",
		async (retentionDays) => {
			const { manager, host, configPath } = await setup({
				hotZone: 300,
				retentionDays,
			});
			prewarmEntries(manager);
			createWiring({
				configPath,
				prewarm: { stream: twoDirectoryAnswers() },
			})(host.api);
			await finishPrewarm(host);
			const first = await appendSettledCompaction(host, manager);

			const { pages } = first.details as { pages: { path: string }[] };
			const oldPage = pages[0]?.path;
			if (oldPage === undefined) throw new Error("missing first page");
			const original = await readFile(oldPage, "utf8");
			const expiredAt = new Date(Date.now() - 8 * 86_400_000);
			await utimes(oldPage, expiredAt, expiredAt);
			const { mtimeMs } = await stat(oldPage);

			append(manager, [
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
			]);
			await finishPrewarm(host);
			const second = await settleCompaction(host);
			expect(second.summary).toContain("Second topic");
			expect(second.summary).toContain(oldPage.replaceAll("\\", "/"));
			if (retentionDays === undefined) {
				expect(await readFile(oldPage, "utf8")).toBe(original);
				expect((await stat(oldPage)).mtimeMs).toBe(mtimeMs);
			} else {
				await expect(readFile(oldPage, "utf8")).rejects.toMatchObject({
					code: "ENOENT",
				});
			}
		},
	);

	it("moves the directory into index-001.md at the boundary", async () => {
		const { manager, configPath } = await setup({
			index: { budgetTokens: 20 },
		});
		prewarmEntries(manager);
		const host = hostOf(
			manager,
			{ tokens: 1_500, contextWindow: 2_000, percent: 75 },
			{
				stream: (() =>
					answer("p001 实现落地：页文件怎么写")) as unknown as PrewarmStream,
			},
		);
		createWiring({ configPath })(host.api);

		await host.fire("turn_end", {
			context: { llmMessages: llmMessages() },
			message: { role: "assistant" },
			outcome: "completed",
		});
		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];
		const compaction = result?.entries?.find(
			(entry) => entry.type === "compaction",
		);
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");

		expect(compaction.summary).toContain("- 更早的历史：");
		expect(compaction.summary).toContain("index-001.md");
		const indexRef = (compaction.details as { indexRef?: string }).indexRef;
		expect(indexRef).toContain("index-001.md");
		const index = await readFile(indexRef ?? "", "utf8");
		expect(index).toContain("- 实现落地");
	});

	it.each(["warn", "silent"] as const)(
		"skips on prewarm timeout and respects the %s log level",
		async (logLevel) => {
			const { manager, configPath } = await setup({
				prewarm: { waitMs: 10 },
				logLevel,
			});
			prewarmEntries(manager);
			const before = manager.getBranch().map((entry) => entry.id);
			const host = hostOf(
				manager,
				{ tokens: 1_500, contextWindow: 2_000, percent: 75 },
				{ stream: (() => pendingAnswer()) as unknown as PrewarmStream },
			);
			createWiring({ configPath })(host.api);

			await host.fire("turn_end", {
				context: { llmMessages: llmMessages() },
				message: { role: "assistant" },
				outcome: "completed",
			});
			const result = await host.fire("agent_before_settle", {
				outcome: "completed",
			});

			expect(result).toEqual([undefined]);
			expect(manager.getBranch().map((entry) => entry.id)).toEqual(before);
			expect(host.notifications).toEqual(
				logLevel === "warn"
					? [
							{
								type: "warning",
								message:
									"pi-download-more-ram: prewarm timed out; skipped compaction",
							},
						]
					: [],
			);
			await host.fire("session_shutdown", { reason: "quit" });
		},
	);

	it("skips once when Esc aborts the wait and still counts the skip", async () => {
		const { manager, configPath, pagesDir } = await setup();
		prewarmEntries(manager);
		const abort = new AbortController();
		const host = hostOf(
			manager,
			{ tokens: 1_500, contextWindow: 2_000, percent: 75 },
			{
				stream: (() => pendingAnswer()) as unknown as PrewarmStream,
				signal: abort.signal,
			},
		);
		createWiring({ configPath })(host.api);

		await host.fire("turn_end", {
			context: { llmMessages: llmMessages() },
			message: { role: "assistant" },
			outcome: "completed",
		});
		const pending = host.fire("agent_before_settle", {
			outcome: "completed",
		});
		await vi.waitFor(() =>
			expect(host.statuses.get("pi-download-more-ram")).toBe(
				"waiting for prewarm…",
			),
		);
		abort.abort();

		expect(await pending).toEqual([undefined]);
		expect(host.notifications).toEqual([]);
		expect(existsSync(pagesDir)).toBe(false);
		const cancels: (boolean | undefined)[] = [];
		for (let index = 0; index < 3; index += 1) {
			const [result] = (await host.fire("session_before_compact", {
				reason: "threshold",
				preparation: { tokensBefore: 1_500 },
				signal: new AbortController().signal,
			})) as [{ cancel?: boolean } | undefined];
			cancels.push(result?.cancel);
		}
		expect(cancels).toEqual([true, true, undefined]);
		await host.fire("session_shutdown", { reason: "quit" });
	});

	it("writes nothing when Esc aborts before committing the second ready prewarm", async () => {
		const abort = new AbortController();
		const { host, pagesDir } = await twoReadyPrewarms({
			budgetTokens: 20,
			signal: abort.signal,
		});

		abort.abort();
		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toEqual([undefined]);
		expect(existsSync(pagesDir)).toBe(false);
		expect(host.records).toEqual([]);
	});

	it("lets native compaction through after maxSkips", async () => {
		const { manager, configPath } = await setup();
		prewarmEntries(manager);
		const host = hostOf(manager, {
			tokens: 1_500,
			contextWindow: 2_000,
			percent: 75,
		});
		createWiring({ configPath })(host.api);

		const results: { cancel?: boolean }[] = [];
		for (let index = 0; index < 4; index += 1) {
			const [result] = (await host.fire("session_before_compact", {
				reason: "threshold",
				preparation: { tokensBefore: 1_500 },
				signal: new AbortController().signal,
			})) as [{ cancel?: boolean }];
			results.push(result ?? {});
		}

		expect(results.map((result) => result.cancel)).toEqual([
			true,
			true,
			true,
			undefined,
		]);
	});

	it("discards a prewarm that resolves after Esc", async () => {
		let release = (): void => undefined;
		const reply = new Promise<void>((resolve) => {
			release = resolve;
		});
		const { manager, configPath, pagesDir } = await setup({
			prewarm: { waitMs: 5_000 },
		});
		prewarmEntries(manager);
		const abort = new AbortController();
		const host = hostOf(
			manager,
			{ tokens: 1_500, contextWindow: 2_000, percent: 75 },
			{
				signal: abort.signal,
				stream: (() => ({
					result: async () => {
						await reply;
						return answer("p001 实现落地：页文件怎么写").result();
					},
				})) as unknown as PrewarmStream,
			},
		);
		createWiring({ configPath })(host.api);
		await host.fire("turn_end", {
			context: { llmMessages: llmMessages() },
			message: { role: "assistant" },
			outcome: "completed",
		});
		const pending = host.fire("agent_before_settle", { outcome: "completed" });
		await vi.waitFor(() =>
			expect(host.statuses.get("pi-download-more-ram")).toBe(
				"waiting for prewarm…",
			),
		);
		abort.abort();

		expect(await pending).toEqual([undefined]);
		release();
		await reply;
		expect(existsSync(pagesDir)).toBe(false);
		expect(host.notifications).toEqual([]);
	});

	it("counts plan skips and eventually lets native compaction through", async () => {
		const { manager, configPath, pagesDir } = await setup();
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 600 },
			{ kind: "user", tokens: 600 },
			{ kind: "assistant", tokens: 600 },
		]);
		const host = hostOf(manager, {
			tokens: 1_500,
			contextWindow: 2_000,
			percent: 75,
		});
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const results: { cancel?: boolean }[] = [];
		for (let index = 0; index < 6; index += 1) {
			const [result] = (await host.fire("session_before_compact", {
				reason: "threshold",
				preparation: { tokensBefore: 1_500 },
				signal: new AbortController().signal,
			})) as [{ cancel?: boolean }];
			results.push(result ?? {});
		}

		expect(results.map((result) => result.cancel)).toEqual([
			true,
			true,
			true,
			undefined,
			undefined,
			undefined,
		]);
	});

	it("clears the prewarm status when the background run finishes", async () => {
		const { manager, configPath } = await setup();
		prewarmEntries(manager);
		let release = (): void => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const stream = (() => ({
			result: async () => {
				await gate;
				return await answer("p001 实现落地：页文件怎么写").result();
			},
		})) as unknown as PrewarmStream;
		const host = hostOf(
			manager,
			{ tokens: 1_500, contextWindow: 2_000, percent: 75 },
			{ stream },
		);
		createWiring({ configPath })(host.api);

		await host.fire("turn_end", {
			context: { llmMessages: llmMessages() },
			message: { role: "assistant" },
			outcome: "completed",
		});
		expect(host.statuses.get("pi-download-more-ram")).toContain("prewarming");

		release();
		await vi.waitFor(() =>
			expect(host.statuses.get("pi-download-more-ram")).toBeUndefined(),
		);
	});

	it("drops the in-flight prewarm on branch switch", async () => {
		const { manager, configPath } = await setup();
		prewarmEntries(manager);
		const host = hostOf(
			manager,
			{ tokens: 1_500, contextWindow: 2_000, percent: 75 },
			{ stream: (() => pendingAnswer()) as unknown as PrewarmStream },
		);
		createWiring({ configPath })(host.api);

		await host.fire("turn_end", {
			context: { llmMessages: llmMessages() },
			message: { role: "assistant" },
			outcome: "completed",
		});
		await host.fire("session_before_switch", { reason: "new" });
		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toEqual([undefined]);
		expect(host.notifications[0]?.message).toContain("no prewarmed");
		await host.fire("session_shutdown", { reason: "quit" });
	});
});

describe("session lifecycle", () => {
	it("reloads the config on every session start", async () => {
		const { host, configPath } = await setup();
		const good = await readFile(configPath, "utf8");
		createWiring({ configPath })(host.api);

		await writeFile(configPath, "{ broken", "utf8");
		await host.fire("session_start");
		expect(host.notifications).toHaveLength(1);
		expect(host.notifications[0]?.message).toContain("config");

		await writeFile(configPath, good, "utf8");
		await host.fire("session_start");
		expect(host.notifications).toHaveLength(1);

		await writeFile(configPath, "{ broken", "utf8");
		await host.fire("session_start");
		expect(host.notifications).toHaveLength(2);
	});
});
