import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULTS } from "../../src/config/index.ts";
import piBrowserUseLite from "../../src/index.ts";
import {
	createSessionPolicy,
	type PolicyDenial,
} from "../../src/policy/index.ts";
import {
	callTool,
	cleanupConfig,
	fakeApi,
	stubBridge,
	useConfig,
} from "../helpers/extension-api.ts";
import { nth } from "../helpers/nth.ts";

afterEach(() => {
	vi.restoreAllMocks();
	cleanupConfig();
});

const LOCKED: PolicyDenial = {
	class: "locked",
	message: "browser control is locked",
	hint: "Run /chrome authorize on",
};

it("AC2: 未授权时 browser 返回 locked，执行器没跑", async () => {
	useConfig();
	const { api, registered } = fakeApi();
	stubBridge();
	piBrowserUseLite(api);

	expect(registered.map((tool) => tool.name)).toEqual(["browser"]);
	for (const tool of registered) {
		const result = await callTool(tool);
		// 执行器只要跑了就会是执行器的文案（桥没起报 extension_missing），这里必须是策略的。
		expect(result.content).toStrictEqual([
			{
				type: "text",
				text: "locked: browser control is locked\nhint: Run /chrome authorize on",
			},
		]);
		expect(result.details).toStrictEqual({ error: LOCKED });
		expect(result.isError).toBe(true);
	}
});

it("AC3: 授权打开后放行，关掉后同一调用立即被拒", async () => {
	useConfig({ policy: { authorizeOnStart: true } });
	const { api, registered, startup } = fakeApi();
	stubBridge();
	piBrowserUseLite(api);
	await startup();

	const allowed = await callTool(nth(registered, 0), {
		steps: [{ tabs: true }],
	});
	expect(allowed.details).toMatchObject({
		error: { class: "extension_missing" },
	});
	expect(JSON.stringify(allowed.content)).not.toContain("locked:");

	const policy = createSessionPolicy(DEFAULTS.policy);
	expect(policy.check()).toStrictEqual(LOCKED);
	policy.authorize(true);
	expect(policy.check()).toBeUndefined();
	policy.authorize(false);
	expect(policy.check()).toStrictEqual(LOCKED);
});

it("AC5: 会话结束回调后授权回到未授权，源码里没有定时器", async () => {
	useConfig({ policy: { authorizeOnStart: true } });
	const { api, registered, shutdown, startup } = fakeApi();
	stubBridge();
	piBrowserUseLite(api);
	await startup();

	const before = await callTool(nth(registered, 0));
	expect(JSON.stringify(before.content)).not.toContain("locked:");
	await shutdown();
	const result = await callTool(nth(registered, 0));
	expect(result.details).toStrictEqual({ error: LOCKED });

	const policy = createSessionPolicy({
		...DEFAULTS.policy,
		authorizeOnStart: true,
	});
	policy.endSession();
	expect(policy.authorized).toBe(false);

	const sources = ["../../src/policy/index.ts", "../../src/index.ts"].map(
		(path) => readFileSync(new URL(path, import.meta.url), "utf8"),
	);
	expect(sources.join("\n")).not.toMatch(
		/setTimeout|setInterval|setImmediate|queueMicrotask/,
	);
});

async function start(id: string, reason: "startup" | "reload" = "startup") {
	const session = fakeApi();
	piBrowserUseLite(session.api);
	await session.startup(id, reason);
	return session;
}

it("reload 恢复同一会话的授权和工具，退出清除记录", async () => {
	useConfig();
	stubBridge();
	const first = await start("reloaded");
	await first.runCommand("chrome", "authorize on");
	await first.shutdown("reload");
	const restored = await start("reloaded", "reload");
	expect(restored.activeTools).toEqual(["browser"]);
	await restored.shutdown();
	const fresh = await start("reloaded");
	expect(fresh.activeTools).toHaveLength(0);
	await fresh.shutdown();
});

it("独立会话不继承授权，显式关闭在 reload 后保留", async () => {
	useConfig();
	stubBridge();
	const parent = await start("parent");
	await parent.runCommand("chrome", "authorize on");
	const child = await start("child");
	expect(child.activeTools).toHaveLength(0);
	expect((await callTool(nth(child.registered, 0))).details).toEqual({
		error: LOCKED,
	});
	await child.runCommand("chrome", "authorize on");
	await child.runCommand("chrome", "authorize off");
	await child.shutdown("reload");
	const restored = await start("child", "reload");
	expect(restored.activeTools).toHaveLength(0);
	expect((await callTool(nth(restored.registered, 0))).details).toEqual({
		error: LOCKED,
	});
	expect(parent.activeTools).toEqual(["browser"]);
	await restored.shutdown();
	await parent.shutdown();
});

it("AC6: policy.authorizeOnStart 为真时加载后不经任何命令即可调用", async () => {
	useConfig({ policy: { authorizeOnStart: true } });
	const { api, registered, startup } = fakeApi();
	stubBridge();
	piBrowserUseLite(api);
	await startup();

	for (const tool of registered) {
		const result = await callTool(tool);
		expect(JSON.stringify(result.content)).not.toContain("locked:");
	}
});
