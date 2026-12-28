import {
	mkdir,
	mkdtemp,
	readFile,
	rm,
	stat,
	utimes,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it, vi } from "vitest";
import { archiveFilePath, writeArchive } from "../src/archive/index.ts";
import { createWiring } from "../src/index.ts";
import { appendAssistant, appendToolResult, appendUser } from "./helpers.ts";

type Handler = (event: unknown, ctx: ExtensionContext) => unknown;

const temps: string[] = [];
afterEach(async () => {
	vi.unstubAllGlobals();
	for (const dir of temps.splice(0))
		await rm(dir, { recursive: true, force: true });
});

async function temporaryDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "pi-demand-compact-baseline-"));
	temps.push(dir);
	return dir;
}

function load(
	handlers: Map<string, Handler[]>,
	options: { configPath?: string },
) {
	const pi = {
		on(event: string, handler: Handler) {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
			return () => {};
		},
	} as unknown as ExtensionAPI;
	createWiring(options)(pi);
}

async function emit(
	handlers: Map<string, Handler[]>,
	event: string,
	payload: unknown,
	ctx: ExtensionContext,
): Promise<unknown[]> {
	const results: unknown[] = [];
	for (const handler of handlers.get(event) ?? []) {
		results.push(await handler(payload, ctx));
	}
	return results;
}

function contextFor(
	manager: SessionManager,
	extra: Record<string, unknown> = {},
): ExtensionContext {
	return {
		sessionManager: manager,
		ui: { notify: vi.fn() },
		model: { contextWindow: 128_000, provider: "test", id: "model" },
		getContextUsage: vi.fn(() => undefined),
		compact: vi.fn(),
		...extra,
	} as unknown as ExtensionContext;
}

async function writeConfig(dir: string, data: unknown): Promise<string> {
	await mkdir(dir, { recursive: true });
	const path = join(dir, "config.json");
	await writeFile(path, JSON.stringify(data), "utf8");
	return path;
}

function compactEvent(
	branch: ReturnType<SessionManager["getBranch"]>,
	cut: string,
	extra: Record<string, unknown> = {},
) {
	return {
		type: "session_before_compact",
		preparation: { firstKeptEntryId: cut, tokensBefore: 123 },
		branchEntries: branch,
		reason: "threshold",
		willRetry: false,
		signal: new AbortController().signal,
		...extra,
	};
}

describe("baseline wiring", () => {
	it("replaces compaction with an archived plaintext readback and no model call", async () => {
		const dir = await temporaryDir();
		const archiveDir = join(dir, "archive");
		const configPath = await writeConfig(dir, {
			archive: { dir: archiveDir, stripThinking: true },
			retain: { userTokens: 100, userTotalTokens: 100 },
		});
		const manager = SessionManager.inMemory();
		const u1 = appendUser(manager, "early decision: alpha");
		appendAssistant(manager, [
			{ type: "thinking", thinking: "secret chain" },
			{ type: "text", text: "answer one" },
			{
				type: "toolCall",
				id: "call-1",
				name: "read",
				arguments: { path: "a" },
			},
		]);
		appendToolResult(manager, "call-1", "read", "tool evidence");
		const u2 = appendUser(manager, "revised decision: beta");
		const cut = appendUser(manager, "recent request");
		const handlers = new Map<string, Handler[]>();
		load(handlers, { configPath });
		const ctx = contextFor(manager);
		const before = vi.fn();
		vi.stubGlobal("fetch", before);

		const results = await emit(
			handlers,
			"session_before_compact",
			compactEvent(manager.getBranch(), cut),
			ctx,
		);
		expect(results).toHaveLength(1);
		const result = results[0] as {
			compaction: {
				summary: string;
				firstKeptEntryId: string;
				details: {
					archivePath: string;
					entries: number;
					retainedUsers: number;
				};
			};
		};
		expect(result.compaction.firstKeptEntryId).toBe(cut);
		expect(result.compaction.details.entries).toBe(4);
		expect(result.compaction.details.retainedUsers).toBe(2);
		expect(result.compaction.summary).toContain("alpha");
		expect(result.compaction.summary).toContain("beta");
		expect(result.compaction.summary).toContain(
			result.compaction.details.archivePath.replaceAll("\\", "/"),
		);

		const archive = await readFile(
			result.compaction.details.archivePath,
			"utf8",
		);
		expect(archive).toContain("early decision: alpha");
		expect(archive).toContain("revised decision: beta");
		expect(archive).toContain("tool evidence");
		expect(archive).not.toContain("secret chain");
		expect(archive).not.toContain("recent request");
		expect(before).not.toHaveBeenCalled();
		expect(u1).not.toBe(u2);
	});

	it("leaves Pi compaction alone only when the matching takeover config is disabled", async () => {
		const dir = await temporaryDir();
		const configPath = await writeConfig(dir, {
			archive: { dir: join(dir, "archive") },
			compaction: { takeoverAuto: false, takeoverCompact: true },
		});
		const manager = SessionManager.inMemory();
		appendUser(manager, "one");
		const cut = appendUser(manager, "two");
		const handlers = new Map<string, Handler[]>();
		load(handlers, { configPath });
		const ctx = contextFor(manager);
		const branch = manager.getBranch();
		expect(
			await emit(
				handlers,
				"session_before_compact",
				compactEvent(branch, cut),
				ctx,
			),
		).toEqual([undefined]);

		// Manual /compact still takes over, including when custom instructions are supplied.
		const manual = (
			await emit(
				handlers,
				"session_before_compact",
				compactEvent(branch, cut, {
					reason: "manual",
					customInstructions: "focus",
				}),
				ctx,
			)
		)[0] as { compaction: { summary: string } };
		expect(manual.compaction.summary).toContain("Readback");
		expect([...handlers.keys()].sort()).toEqual([
			"agent_settled",
			"session_before_compact",
			"session_start",
		]);

		const disabledCompact = await writeConfig(join(dir, "disabled"), {
			archive: { dir: join(dir, "archive2") },
			compaction: { takeoverAuto: true, takeoverCompact: false },
		});
		const handlers2 = new Map<string, Handler[]>();
		load(handlers2, { configPath: disabledCompact });
		expect(
			await emit(
				handlers2,
				"session_before_compact",
				compactEvent(branch, cut, { reason: "manual" }),
				ctx,
			),
		).toEqual([undefined]);
	});

	it("cancels instead of falling back to the model when config is invalid", async () => {
		const dir = await temporaryDir();
		const configPath = await writeConfig(dir, { bad: true });
		const manager = SessionManager.inMemory();
		appendUser(manager, "one");
		const cut = appendUser(manager, "two");
		const handlers = new Map<string, Handler[]>();
		load(handlers, { configPath });
		const ctx = contextFor(manager);
		expect(
			await emit(
				handlers,
				"session_before_compact",
				compactEvent(manager.getBranch(), cut),
				ctx,
			),
		).toEqual([{ cancel: true }]);
	});

	it("triggers compaction at the effective watermark and skips below it", async () => {
		const dir = await temporaryDir();
		const configPath = await writeConfig(dir, {
			archive: { dir: join(dir, "archive") },
			watermark: { threshold: 1000, reserveTokens: 600, enabled: true },
		});
		const manager = SessionManager.inMemory();
		appendUser(manager, "hello");
		const compact = vi.fn(
			(options?: { onComplete?: (result: unknown) => void }) => {
				options?.onComplete?.({});
			},
		);
		const usage = vi.fn(() => ({
			tokens: 399,
			contextWindow: 1000,
			percent: 39.9,
		}));
		const ctx = contextFor(manager, { getContextUsage: usage, compact });
		const handlers = new Map<string, Handler[]>();
		load(handlers, { configPath });
		await emit(
			handlers,
			"agent_settled",
			{ type: "agent_settled", aborted: false },
			ctx,
		);
		expect(compact).not.toHaveBeenCalled();

		usage.mockReturnValue({ tokens: 400, contextWindow: 1000, percent: 40 });
		await emit(
			handlers,
			"agent_settled",
			{ type: "agent_settled", aborted: false },
			ctx,
		);
		expect(compact).toHaveBeenCalledTimes(1);
	});

	it("retries the watermark on the next settled run after a transient failure", async () => {
		const dir = await temporaryDir();
		const configPath = await writeConfig(dir, {
			watermark: { threshold: 100 },
		});
		const handlers = new Map<string, Handler[]>();
		load(handlers, { configPath });
		const compact = vi.fn((options: { onError: (error: Error) => void }) =>
			options.onError(new Error("busy")),
		);
		const ctx = contextFor(SessionManager.inMemory(), {
			compact,
			getContextUsage: () => ({ tokens: 100, contextWindow: 128000 }),
		});
		for (const aborted of [false, true, false]) {
			await emit(
				handlers,
				"agent_settled",
				{ type: "agent_settled", aborted },
				ctx,
			);
		}
		expect(compact).toHaveBeenCalledTimes(2);
	});

	it("supports percentage watermarks and per-model overrides", async () => {
		const dir = await temporaryDir();
		const configPath = await writeConfig(dir, {
			archive: { dir: join(dir, "archive") },
			watermark: {
				threshold: "50%",
				reserveTokens: 100,
				models: {
					"test/model": { threshold: "25%", reserveTokens: 0 },
					"other/model": { threshold: 100 },
				},
			},
		});
		const manager = SessionManager.inMemory();
		appendUser(manager, "hello");
		const compact = vi.fn(
			(options?: { onComplete?: (result: unknown) => void }) => {
				options?.onComplete?.({});
			},
		);
		const usage = vi.fn(() => ({
			tokens: 249,
			contextWindow: 1000,
			percent: 24.9,
		}));
		const ctx = contextFor(manager, { getContextUsage: usage, compact });
		const handlers = new Map<string, Handler[]>();
		load(handlers, { configPath });

		// test/model: 25% of 1000 = 250, reserve 0 => 250.
		await emit(
			handlers,
			"agent_settled",
			{ type: "agent_settled", aborted: false },
			ctx,
		);
		expect(compact).not.toHaveBeenCalled();
		usage.mockReturnValue({ tokens: 250, contextWindow: 1000, percent: 25 });
		await emit(
			handlers,
			"agent_settled",
			{ type: "agent_settled", aborted: false },
			ctx,
		);
		expect(compact).toHaveBeenCalledTimes(1);
	});

	it("cleans old archives on session_start while keeping the current session directory", async () => {
		const dir = await temporaryDir();
		const archiveDir = join(dir, "archive");
		const configPath = await writeConfig(dir, {
			archive: { dir: archiveDir, retentionDays: 30 },
		});
		const manager = SessionManager.inMemory();
		const oldFile = archiveFilePath(archiveDir, "old-session", "old-leaf");
		const keepFile = archiveFilePath(
			archiveDir,
			manager.getSessionId(),
			"old-leaf",
		);
		await writeArchive(oldFile, "old");
		await writeArchive(keepFile, "keep");
		const old = new Date(Date.now() - 31 * 86_400_000);
		await utimes(oldFile, old, old);
		await utimes(keepFile, old, old);
		const handlers = new Map<string, Handler[]>();
		load(handlers, { configPath });
		await emit(
			handlers,
			"session_start",
			{ type: "session_start", reason: "startup" },
			contextFor(manager),
		);
		await expect(stat(oldFile)).rejects.toThrow();
		expect(await readFile(keepFile, "utf8")).toBe("keep");
	});

	it("isolates archive files across sibling branches", async () => {
		const dir = await temporaryDir();
		const archiveDir = join(dir, "archive");
		const configPath = await writeConfig(dir, {
			archive: { dir: archiveDir },
			retain: { userTokens: 100, userTotalTokens: 100 },
		});
		const manager = SessionManager.inMemory();
		const root = appendUser(manager, "shared root");
		const a = appendAssistant(manager, [
			{ type: "text", text: "branch A reply" },
		]);
		const handlers = new Map<string, Handler[]>();
		load(handlers, { configPath });
		const ctx = contextFor(manager);
		const resA = (
			await emit(
				handlers,
				"session_before_compact",
				compactEvent(manager.getBranch(), a),
				ctx,
			)
		)[0] as {
			compaction: { details: { archivePath: string } };
		};
		const pathA = resA.compaction.details.archivePath;

		manager.branch(root);
		appendUser(manager, "branch B request");
		const b = appendAssistant(manager, [
			{ type: "text", text: "branch B reply" },
		]);
		const resB = (
			await emit(
				handlers,
				"session_before_compact",
				compactEvent(manager.getBranch(), b),
				ctx,
			)
		)[0] as {
			compaction: { details: { archivePath: string } };
		};
		const pathB = resB.compaction.details.archivePath;
		expect(pathA).not.toBe(pathB);
		const archiveB = await readFile(pathB, "utf8");
		expect(archiveB).toContain("branch B request");
		expect(archiveB).not.toContain("branch A reply");
	});
});
