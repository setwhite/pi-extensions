import { afterEach, expect, it, vi } from "vitest";
import { Bridge } from "../../../src/bridge/index.ts";
import { DEFAULTS } from "../../../src/config/index.ts";
import piBrowserUseLite from "../../../src/index.ts";
import type { BridgeStatus } from "../../../src/protocol/index.ts";
import {
	callTool,
	cleanupConfig,
	fakeApi,
	notifyMock,
	stubBridge,
	useConfig,
} from "../../helpers/extension-api.ts";

/** 桥此刻报的连接状态。client 模式下本地看不见扩展，得由 describe 问 owner。 */
function status(connected: boolean): BridgeStatus {
	return {
		mode: "server",
		url: "http://127.0.0.1:17318",
		connected,
		queuedCommands: 0,
		pendingCommands: 0,
	};
}

/** 让桥表现为已连接。 */
function stubDescribe(connected: boolean) {
	return vi
		.spyOn(Bridge.prototype, "describe")
		.mockResolvedValue(status(connected));
}

afterEach(() => {
	vi.restoreAllMocks();
	notifyMock.mockClear();
	cleanupConfig();
});

it("reload 交接授权和 target，只有真正退出才清理", async () => {
	useConfig();
	stubBridge({ connected: true });
	const send = vi
		.mocked(Bridge.prototype.send)
		.mockResolvedValueOnce({ id: 19 })
		.mockResolvedValueOnce({ mode: "refs" });
	const first = fakeApi();
	piBrowserUseLite(first.api);
	await first.startup();
	await first.runCommand("chrome", "authorize on");
	const act = first.registered.find((tool) => tool.name === "browser");
	if (!act) throw new Error("browser missing");
	expect(
		(await callTool(act, { steps: [["go", "https://a"]] })).details,
	).toMatchObject({ ok: true });
	await first.shutdown("reload");
	expect(send.mock.calls.map(([action]) => action)).toEqual([
		"page.navigate",
		"page.snapshot",
	]);
	const second = fakeApi();
	piBrowserUseLite(second.api);
	await second.startup("s1", "reload");
	expect(second.activeTools).toEqual(["browser"]);
	expect(await second.runCommand("chrome", "status")).toContain("target: 19");
	await second.shutdown();
	expect(send).toHaveBeenLastCalledWith(
		"automation.cleanup",
		expect.objectContaining({ sessionKey: "s1" }),
		expect.anything(),
	);
});

it("AC14: 会话结束时按 closeOwnTabsOnExit 发 automation.cleanup", async () => {
	const send = vi.spyOn(Bridge.prototype, "send").mockResolvedValue(undefined);
	stubDescribe(true);
	useConfig();
	const { api, shutdown } = fakeApi();
	piBrowserUseLite(api);

	await shutdown();

	expect(send).toHaveBeenCalledWith(
		"automation.cleanup",
		{ sessionKey: "s1", closeOwnTabs: DEFAULTS.policy.closeOwnTabsOnExit },
		{ timeoutMs: 5_000 },
	);
});

it("AC14: closeOwnTabsOnExit 为 false 时关进参数", async () => {
	const send = vi.spyOn(Bridge.prototype, "send").mockResolvedValue(undefined);
	stubDescribe(true);
	useConfig({ policy: { closeOwnTabsOnExit: false } });
	const { api, shutdown } = fakeApi();
	piBrowserUseLite(api);

	await shutdown();

	expect(send).toHaveBeenCalledWith(
		"automation.cleanup",
		{ sessionKey: "s1", closeOwnTabs: false },
		{ timeoutMs: 5_000 },
	);
});

it("AC14: 清理失败要对用户说出来，不吞", async () => {
	vi.spyOn(Bridge.prototype, "send").mockRejectedValue(
		new Error("bridge_unreachable: the bridge is not running (stopped)"),
	);
	stubDescribe(true);
	useConfig();
	const { api, shutdown } = fakeApi();
	piBrowserUseLite(api);

	await shutdown();

	expect(notifyMock).toHaveBeenCalledWith(
		"could not clean up the automation tabs: bridge_unreachable: the bridge is not running (stopped)",
		"warning",
	);
});

it("AC14: 本会话建过 target 时，扩展没连着也发 cleanup", async () => {
	vi.spyOn(Bridge.prototype, "start").mockResolvedValue(undefined);
	const send = vi
		.spyOn(Bridge.prototype, "send")
		.mockResolvedValueOnce({ id: 9 })
		.mockResolvedValueOnce({ mode: "refs" });
	// 第一次 describe 是 navigate 的首次轮询检查，之后是退出时的连接检查。
	vi.spyOn(Bridge.prototype, "describe")
		.mockResolvedValueOnce(status(true))
		.mockResolvedValue(status(false));
	useConfig({ policy: { authorizeOnStart: true } });
	const { api, registered, startup, shutdown } = fakeApi();
	piBrowserUseLite(api);
	await startup();
	const navigate = registered.find((tool) => tool.name === "browser");
	if (navigate === undefined) throw new Error("browser is not registered");

	expect(
		(await callTool(navigate, { steps: [["go", "https://a"]] })).details,
	).toMatchObject({ ok: true });
	await shutdown();

	expect(send).toHaveBeenLastCalledWith(
		"automation.cleanup",
		{ sessionKey: "s1", closeOwnTabs: DEFAULTS.policy.closeOwnTabsOnExit },
		{ timeoutMs: 5_000 },
	);
});

it("AC14: 既没建过 target、扩展也没连着时，不发 cleanup 也不提示", async () => {
	const send = vi.spyOn(Bridge.prototype, "send").mockResolvedValue(undefined);
	stubDescribe(false);
	useConfig();
	const { api, shutdown } = fakeApi();
	piBrowserUseLite(api);

	await shutdown();

	expect(send).not.toHaveBeenCalled();
	expect(notifyMock).not.toHaveBeenCalled();
});
