import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Bridge } from "../../src/bridge/index.ts";
import browser from "../../src/index.ts";
import { BridgeError } from "../../src/protocol/index.ts";
import {
	callTool,
	cleanupConfig,
	fakeApi,
	stubBridge,
	useConfig,
} from "../helpers/extension-api.ts";
import { nth } from "../helpers/nth.ts";

beforeEach(() => stubBridge({ connected: true }));
afterEach(() => {
	vi.restoreAllMocks();
	cleanupConfig();
});

it("默认只注册一个串行工具。授权、撤销不影响其他工具", async () => {
	useConfig();
	const app = fakeApi();
	app.api.setActiveTools(["read"]);
	browser(app.api);
	await app.startup();
	expect(
		app.registered.map((t) => [t.name, t.defaultActive, t.executionMode]),
	).toEqual([["browser", false, "sequential"]]);
	expect(app.activeTools).toEqual(["read"]);
	await app.runCommand("chrome", "on");
	expect(app.activeTools).toEqual(["read", "browser"]);
	await app.runCommand("chrome", "off");
	expect(app.activeTools).toEqual(["read"]);
	expect(
		(await callTool(nth(app.registered, 0), { steps: [["tabs"]] })).isError,
	).toBe(true);
	expect(Bridge.prototype.send).not.toHaveBeenCalled();
});

it("禁用的操作既不暴露给模型也不能通过直接调用执行", async () => {
	useConfig({
		policy: { authorizeOnStart: true },
		tools: { chrome_cdp: { enabled: false } },
	});
	const app = fakeApi();
	browser(app.api);
	await app.startup();
	expect(app.activeTools).toEqual(["browser"]);
	const tool = nth(app.registered, 0);
	expect(tool.parameters).toMatchObject({
		properties: { steps: { items: { type: "array" } } },
	});
	expect(tool.description).not.toContain("cdp");
	const result = await callTool(tool, {
		steps: [
			["open", "https://example.org"],
			["cdp", "Page.enable"],
		],
	});
	expect(result.details).toMatchObject({ error: { class: "bad_args" } });
	expect(Bridge.prototype.send).not.toHaveBeenCalled();
});

it("browser is sequential, session-locked and hides disabled verbs", async () => {
	useConfig({ tools: { chrome_cdp: { enabled: false } } });
	const app = fakeApi();
	browser(app.api);
	await app.startup("s2");
	expect(app.activeTools).toEqual([]);
	const tool = nth(app.registered, 0);
	expect(tool.description).not.toContain("cdp");
	expect(tool.executionMode).toBe("sequential");
	await app.runCommand("chrome", "on");
	expect(app.activeTools).toEqual(["browser"]);
	expect((await callTool(tool, { steps: [["tabs"]] })).details).toMatchObject({
		error: { class: "locked" },
	});
	expect(Bridge.prototype.send).not.toHaveBeenCalled();
});

it("browser dispatches tuples through the authorized session", async () => {
	useConfig({ policy: { authorizeOnStart: true } });
	const app = fakeApi();
	browser(app.api);
	await app.startup();
	const send = vi
		.mocked(Bridge.prototype.send)
		.mockResolvedValueOnce({ tabs: [] });
	const tool = nth(app.registered, 0);
	const old = await callTool(tool, { steps: [{ tabs: true }] });
	expect(old.details).toMatchObject({
		completed: 0,
		error: { class: "bad_args", execution: "not_executed" },
	});
	expect(send).not.toHaveBeenCalled();
	const result = await callTool(tool, { steps: [["tabs"]] });
	expect(result.details).toMatchObject({ ok: true, completed: 1 });
	expect(send).toHaveBeenCalledWith(
		"tab.list",
		{ sessionKey: "s1" },
		expect.anything(),
	);
});

it("旧会话迟到的读取不能放行新会话的输入", async () => {
	useConfig({ policy: { authorizeOnStart: true } });
	const app = fakeApi();
	browser(app.api);
	await app.startup();
	const tool = nth(app.registered, 0);
	const lost = new BridgeError("timeout", "lost", "unknown");
	const submit = () => callTool(tool, { steps: [["click", "@r1"]] });
	const send = vi
		.mocked(Bridge.prototype.send)
		.mockRejectedValueOnce(lost)
		.mockImplementationOnce(async () => {
			await app.startup("s1", "reload");
			await submit();
			return { mode: "text", text: "old session" };
		})
		.mockRejectedValueOnce(lost);
	await submit();
	const read = await callTool(tool, { steps: [["text"]] });
	expect(read.details).toMatchObject({ completed: 1 });
	expect((await submit()).details).toMatchObject({
		error: { execution: "not_executed" },
	});
	expect(send).toHaveBeenCalledTimes(3);
});

it("阻止非当前会话调用", async () => {
	useConfig({ policy: { authorizeOnStart: true } });
	const app = fakeApi();
	browser(app.api);
	await app.startup("s2");
	const result = await callTool(nth(app.registered, 0), {
		steps: [["tabs"]],
	});
	expect(result.details).toMatchObject({ error: { class: "locked" } });
	expect(Bridge.prototype.send).not.toHaveBeenCalled();
});

it("撤销授权会停止未完成的批次。重新授权不恢复旧调用", async () => {
	useConfig({ policy: { authorizeOnStart: true } });
	const app = fakeApi();
	browser(app.api);
	await app.startup();
	const send = vi
		.mocked(Bridge.prototype.send)
		.mockImplementation(async (_action, params, options) => {
			expect(params?.sessionKey).toBe("s1");
			await app.runCommand("chrome", "off");
			await app.runCommand("chrome", "on");
			expect(options?.signal?.aborted).toBe(true);
			return { tabs: [] };
		});
	const result = await callTool(nth(app.registered, 0), {
		steps: [["tabs"], ["click", "@r1"]],
	});
	expect(result.details).toMatchObject({
		completed: 1,
		error: { class: "aborted" },
	});
	expect(send).toHaveBeenCalledTimes(1);
});
