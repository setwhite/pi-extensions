import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;
const CODEX = { provider: "openai-codex" };
const OTHER = { provider: "opencode" };

let agentDir: string;
let requests: number;
let handlers: Map<string, Handler>;
let command: (args: string, ctx: unknown) => Promise<void>;
/** 底栏当前文字；setStatus(undefined) 会清空。 */
let status: string | undefined;
let notices: string[];

const request = (async (url: string) => {
	requests++;
	return Response.json(
		String(url).endsWith("status")
			? { revision: "r1" }
			: { revision: "r1", events: [] },
	);
}) as typeof fetch;

function context(model: unknown, hasUI = true) {
	return {
		hasUI,
		model,
		ui: {
			setStatus: (_key: string, text: string | undefined) => {
				status = text;
			},
			notify: (text: string) => notices.push(text),
		},
	};
}

function emit(name: string, event: unknown, ctx: unknown): void {
	handlers.get(name)?.(event, ctx);
}

beforeEach(async () => {
	agentDir = await mkdtemp(join(tmpdir(), "codex-reset-"));
	requests = 0;
	status = undefined;
	notices = [];
	handlers = new Map();
	createWiring({ agentDir, fetch: request })({
		on: (name: string, handler: Handler) => handlers.set(name, handler),
		registerCommand: (_name: string, options: { handler: typeof command }) => {
			command = options.handler;
		},
	} as unknown as ExtensionAPI);
});
afterEach(async () => {
	emit("session_shutdown", {}, context(CODEX));
	await rm(agentDir, { recursive: true, force: true });
});

it("切到 Codex 才查询并显示，切走立即清掉", async () => {
	const ctx = context(OTHER);
	emit("session_start", {}, ctx);
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(requests).toBe(0);
	expect(status).toBeUndefined();

	emit("model_select", { model: CODEX }, ctx);
	await vi.waitFor(() => expect(status).toBe("reset no news"));
	emit("model_select", { model: OTHER }, ctx);
	expect(status).toBeUndefined();

	emit("model_select", { model: CODEX }, ctx);
	await vi.waitFor(() => expect(status).toBe("reset no news"));
	expect(requests).toBe(2);
});

it("恢复的会话用着 Codex 时直接显示", async () => {
	emit("session_start", {}, context(CODEX));
	await vi.waitFor(() => expect(status).toBe("reset no news"));
});

it("查询途中切走或结束会话，结果回来后不再显示", async () => {
	const ctx = context(CODEX);
	emit("session_start", {}, ctx);
	emit("model_select", { model: OTHER }, ctx);
	await vi.waitFor(() => expect(requests).toBe(2));
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(status).toBeUndefined();
});

it("无界面时不联网", async () => {
	emit("session_start", {}, context(CODEX, false));
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(requests).toBe(0);
});

it("命令在任何模型下都能查，且不占底栏", async () => {
	const ctx = context(OTHER);
	emit("session_start", {}, ctx);
	await command("", ctx);
	expect(notices).toEqual([expect.stringContaining("No Codex reset news.")]);
	expect(status).toBeUndefined();
});
