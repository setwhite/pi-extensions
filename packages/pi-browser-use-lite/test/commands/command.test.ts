import { afterEach, expect, it, vi } from "vitest";
import { Bridge } from "../../src/bridge/index.ts";
import {
	completeChromeArgument,
	createChromeCommand,
} from "../../src/commands/index.ts";
import { DEFAULTS, HOST_VERSION } from "../../src/config/index.ts";
import piBrowserUseLite from "../../src/index.ts";
import { createSessionPolicy } from "../../src/policy/index.ts";
import {
	cleanupConfig,
	fakeApi,
	stubBridge,
	useConfig,
} from "../helpers/extension-api.ts";

afterEach(() => {
	vi.restoreAllMocks();
	cleanupConfig();
});

type BridgeStatus = ReturnType<
	import("../../src/bridge/index.ts").Bridge["status"]
>;

/** 桥桩：默认连着扩展；`send` 默认一被调用就让用例红。 */
function fakeBridge(
	status: Partial<BridgeStatus> = {},
	send?: (action: string, params: unknown) => Promise<unknown>,
) {
	return {
		start: vi.fn(async () => undefined),
		describe: vi.fn(
			async () =>
				({
					mode: "server",
					url: "http://127.0.0.1:17318",
					connected: true,
					queuedCommands: 0,
					pendingCommands: 0,
					...status,
				}) as BridgeStatus,
		),
		send: vi.fn(
			send ??
				(() => {
					throw new Error("the command layer must not send browser commands");
				}),
		),
	};
}

function commandOf(
	bridge: ReturnType<typeof fakeBridge>,
	options: {
		targetId?: () => number | undefined;
		target?: {
			get(): number | undefined;
			set(id: number): void;
			clear(): void;
		};
	} = {},
) {
	const policy = createSessionPolicy(DEFAULTS.policy);
	return {
		policy,
		run: (
			args: string,
			context?: Parameters<ReturnType<typeof createChromeCommand>["run"]>[1],
		) =>
			createChromeCommand({
				policy,
				bridge,
				hostVersion: HOST_VERSION,
				...options,
			}).run(args, context),
	};
}

it("AC2: 不带参数时列出 4 个子命令，不含 detach、doctor 与 onboard", async () => {
	const { run } = commandOf(fakeBridge());

	const text = await run("");

	expect(text).toContain("/chrome on");
	expect(text).toContain("/chrome off");
	expect(text).toContain("/chrome attach");
	expect(text).toContain("/chrome status");
	expect(text).not.toContain("/chrome detach");
	expect(text).not.toContain("doctor");
	expect(text).not.toContain("onboard");
});

it("AC2: 认不出的子命令给出报错与出路", async () => {
	const { run } = commandOf(fakeBridge());

	const text = await run("doctor");

	expect(text?.split("\n")[0]).toBe("bad_args: unknown subcommand: doctor");
	expect(text).toContain("hint: run /chrome for the list");
});

it("AC5: status 报 8 项", async () => {
	const { run } = commandOf(
		fakeBridge({ extensionVersion: "0.1.0", queuedCommands: 2 }),
		{ targetId: () => 42 },
	);

	const text = await run("status");

	expect(text).toContain(`host: ${HOST_VERSION}`);
	expect(text).toContain("authorized: off");
	expect(text).toContain("bridge: server");
	expect(text).toContain("port: 17318");
	expect(text).toContain("connected: yes");
	expect(text).toContain("queued: 2");
	expect(text).toContain("extension: 0.1.0");
	expect(text).toContain("target: 42");
});

it("AC5: status 不探测页面时 target 与扩展版本都说没有", async () => {
	const { run } = commandOf(fakeBridge({ connected: false }));

	const text = await run("status");

	expect(text).toContain("connected: no");
	expect(text).toContain("extension: not connected");
	expect(text).toContain("target: none");
});

it("AC3: 桥未连上时 status 打印装扩展的三步", async () => {
	const { run } = commandOf(fakeBridge({ connected: false }));

	const text = await run("status");

	expect(text).toContain("hint: load the unpacked extension");
	expect(text).toContain("chrome://extensions");
	expect(text).toContain("Load unpacked");
	expect(text).toContain("browser-extension");
});

it("AC3: 未连上时 on 照样授权，装扩展的三步只在 status", async () => {
	const bridge = fakeBridge({ connected: false });
	const { policy, run } = commandOf(bridge);

	const on = await run("on");
	const status = await run("status");

	expect(on).toBeUndefined();
	expect(status).toContain("Load unpacked");
	expect(policy.authorized).toBe(true);
});

it("AC3: 连上以后 on 打开授权，off 立刻关掉", async () => {
	const { policy, run } = commandOf(fakeBridge());

	expect(await run("on")).toBeUndefined();
	expect(policy.authorized).toBe(true);
	expect(await run("off")).toBeUndefined();
	expect(policy.authorized).toBe(false);
});

it("AC3: 参数不对时给用法，不改状态", async () => {
	const { policy, run } = commandOf(fakeBridge());

	for (const args of ["authorize", "authorize on", "on extra", "off extra"]) {
		expect(await run(args)).toContain("bad_args: unknown subcommand");
	}
	expect(policy.authorized).toBe(false);
});

it("client 模式下也能授权，status 报 client", async () => {
	const { policy, run } = commandOf(fakeBridge({ mode: "client" }));

	expect(await run("on")).toBeUndefined();
	expect(policy.authorized).toBe(true);
	expect(await run("status")).toContain("bridge: client");
});

it("AC4: 查看与授权子命令不发浏览器命令", async () => {
	const bridge = fakeBridge();
	const { run } = commandOf(bridge);

	for (const args of ["", "status", "on", "off"]) {
		await run(args);
	}

	expect(bridge.send).not.toHaveBeenCalled();
});

it("入口: session_start 先起桥", async () => {
	useConfig();
	const { api, startup } = fakeApi();
	stubBridge();
	piBrowserUseLite(api);

	await startup();

	expect(Bridge.prototype.start).toHaveBeenCalledTimes(1);
});

it("入口: /chrome 注册进扩展，打印走 ui.notify", async () => {
	useConfig();
	const { api, runCommand } = fakeApi();
	piBrowserUseLite(api);

	const text = await runCommand("chrome", "");

	expect(text).toBe(
		["/chrome on", "/chrome off", "/chrome status", "/chrome attach"].join(
			"\n",
		),
	);
});

it("入口: 开关只更新授权状态栏，status 仍打印详情，退出清除状态", async () => {
	useConfig();
	stubBridge();
	const setStatus = vi.fn();
	const app = fakeApi({ hasUI: true, setStatus });
	piBrowserUseLite(app.api);
	await app.startup();
	expect(setStatus).toHaveBeenLastCalledWith(
		"pi-browser-use-lite",
		"chrome off",
	);

	expect(await app.runCommand("chrome", " on ")).toBe("");
	expect(setStatus).toHaveBeenLastCalledWith(
		"pi-browser-use-lite",
		"chrome on",
	);
	const detail = await app.runCommand("chrome", "status");
	expect(detail).toContain("authorized: on");
	expect(detail).toContain("connected: no");
	expect(await app.runCommand("chrome", "off")).toBe("");
	expect(setStatus).toHaveBeenLastCalledWith(
		"pi-browser-use-lite",
		"chrome off",
	);

	await app.shutdown();
	expect(setStatus).toHaveBeenLastCalledWith("pi-browser-use-lite", undefined);
});

it("入口: 状态栏反映启动配置和 reload 恢复的实际授权", async () => {
	useConfig({ policy: { authorizeOnStart: true } });
	stubBridge();
	const setStatus = vi.fn();
	const first = fakeApi({ hasUI: true, setStatus });
	piBrowserUseLite(first.api);
	await first.startup("footer");
	expect(setStatus).toHaveBeenLastCalledWith(
		"pi-browser-use-lite",
		"chrome on",
	);
	await first.runCommand("chrome", "off");
	await first.shutdown("reload");
	const next = fakeApi({ hasUI: true, setStatus });
	piBrowserUseLite(next.api);
	await next.startup("footer", "reload");
	expect(setStatus).toHaveBeenLastCalledWith(
		"pi-browser-use-lite",
		"chrome off",
	);
	await next.shutdown();
});

it("AC5: status 先起桥再读状态", async () => {
	const bridge = fakeBridge();
	const { run } = commandOf(bridge);

	await run("status");

	expect(bridge.start).toHaveBeenCalledTimes(1);
	expect(bridge.describe).toHaveBeenCalledTimes(1);
});

it("补全: 空前缀列全部子命令", () => {
	expect(completeChromeArgument("")?.map((item) => item.value)).toStrictEqual([
		"on",
		"off",
		"status",
		"attach",
	]);
});

it("补全: 输入 o 只剩 on 与 off，每项带说明", () => {
	const items = completeChromeArgument("o");

	expect(items?.map((item) => item.value)).toStrictEqual(["on", "off"]);
	expect(items?.every((item) => item.description !== "")).toBe(true);
});

it("补全: 没匹配返回 null，让 pi 用它自己的", () => {
	expect(completeChromeArgument("zzz")).toBeNull();
});

it("入口: /chrome 注册了参数补全", async () => {
	useConfig();
	const { api, commandOptions } = fakeApi();
	piBrowserUseLite(api);

	const complete = commandOptions("chrome")?.getArgumentCompletions;
	expect(complete?.("status")).toStrictEqual([
		{
			value: "status",
			label: "status",
			description:
				"print host, extension, authorization, bridge and target state",
		},
	]);
});

const CANDIDATES = [
	{ id: 11, title: "First", url: "https://first/", httpTabs: 2 },
	{ id: 22, title: "Second", url: "https://second/", httpTabs: 1 },
];
const FIRST_LABEL = "window #11 — 2 HTTP(S) tabs — First — https://first/";
const SECOND_LABEL = "window #22 — 1 HTTP(S) tab — Second — https://second/";

function attachUi(choice: string | undefined, confirmed: boolean) {
	const select = vi.fn(async (_title: string, _options: string[]) => choice);
	const confirm = vi.fn(async (_title: string, _message: string) => confirmed);
	return { select, confirm, ui: { hasUI: true, select, confirm } };
}

it("attach: 未授权时不问用户也不发命令", async () => {
	const bridge = fakeBridge({}, async () => {
		throw new Error("locked attach must not send");
	});
	const { run } = commandOf(bridge);
	const { select, confirm, ui } = attachUi(SECOND_LABEL, true);

	const text = await run("attach", { sessionKey: "s1", ui });

	expect(text).toBe("locked: browser control is locked\nhint: Run /chrome on");
	expect(select).not.toHaveBeenCalled();
	expect(confirm).not.toHaveBeenCalled();
	expect(bridge.send).not.toHaveBeenCalled();
});

it("attach: 没有交互 UI 时拒绝并说明出路", async () => {
	const bridge = fakeBridge();
	const { run } = commandOf(bridge);
	await run("on");

	const text = await run("attach", {
		sessionKey: "s1",
		ui: {
			hasUI: false,
			select: vi.fn(async () => undefined),
			confirm: vi.fn(async () => false),
		},
	});

	expect(text?.split("\n")[0]).toBe(
		"bad_args: /chrome attach needs an interactive UI",
	);
	expect(text).toContain("hint: run it in TUI or RPC mode");
	expect(bridge.send).not.toHaveBeenCalled();
});

it("attach: 没有 sessionKey 时不发命令", async () => {
	const bridge = fakeBridge();
	const { run } = commandOf(bridge);
	await run("on");
	const { ui } = attachUi(SECOND_LABEL, true);

	const text = await run("attach", { ui });

	expect(text).toBe("bad_args: sessionKey is required");
	expect(bridge.send).not.toHaveBeenCalled();
});

it("attach: 没有候选窗口时给出空结果", async () => {
	const bridge = fakeBridge({}, async () => ({ windows: [] }));
	const { run } = commandOf(bridge);
	await run("on");
	const { select, confirm, ui } = attachUi(SECOND_LABEL, true);

	const text = await run("attach", { sessionKey: "s1", ui });

	expect(text).toBe("no attachable HTTP(S) windows");
	expect(select).not.toHaveBeenCalled();
	expect(confirm).not.toHaveBeenCalled();
	expect(bridge.send).toHaveBeenCalledTimes(1);
});

it("attach: 用户取消选择或确认时不发 attach，目标不变", async () => {
	for (const [choice, confirmed, viaConfirm] of [
		[undefined, true, false],
		[SECOND_LABEL, false, true],
	] as const) {
		const bridge = fakeBridge({}, async () => ({ windows: CANDIDATES }));
		const target = {
			get: vi.fn(() => undefined),
			set: vi.fn(),
			clear: vi.fn(),
		};
		const { run } = commandOf(bridge, { target });
		await run("on");
		const { select, confirm, ui } = attachUi(choice, confirmed);

		const text = await run("attach", { sessionKey: "s1", ui });

		expect(text).toBe("attach cancelled");
		expect(bridge.send).toHaveBeenCalledTimes(1);
		expect(target.set).not.toHaveBeenCalled();
		if (viaConfirm) expect(confirm).toHaveBeenCalledTimes(1);
		else expect(select).toHaveBeenCalledTimes(1);
	}
});

it("attach: 只把用户选中的窗口报回，并写入会话目标", async () => {
	const sent: Array<[string, unknown]> = [];
	const bridge = fakeBridge({}, async (action, params) => {
		sent.push([action, params]);
		if (action === "window.candidates") return { windows: CANDIDATES };
		if (action === "window.attach")
			return {
				windowId: 22,
				tab: { id: 220, active: true, title: "Second", url: "https://second/" },
				httpTabs: 1,
			};
		throw new Error(`unexpected action ${action}`);
	});
	const target = {
		get: vi.fn(() => undefined),
		set: vi.fn(),
		clear: vi.fn(),
	};
	const { run } = commandOf(bridge, { target });
	await run("on");
	const { select, confirm, ui } = attachUi(SECOND_LABEL, true);

	const text = await run("attach", { sessionKey: "s1", ui });

	expect(text).toBe(`attached: ${SECOND_LABEL}`);
	expect(text).not.toContain("First");
	expect(select).toHaveBeenCalledWith(
		"Choose a window to attach to this Pi session:",
		[FIRST_LABEL, SECOND_LABEL],
	);
	expect(confirm.mock.calls[0]?.[1]).toContain(SECOND_LABEL);
	expect(confirm.mock.calls[0]?.[1]).not.toContain("First");
	expect(confirm.mock.calls[0]?.[1]).toContain("switching windows");
	expect(sent).toStrictEqual([
		["window.candidates", { sessionKey: "s1" }],
		[
			"window.attach",
			{ sessionKey: "s1", windowId: 22, expectedUrl: "https://second/" },
		],
	]);
	expect(target.set).toHaveBeenCalledWith(220);
});

it("attach: 窗口在确认后变化时报告扩展错误，不写目标", async () => {
	const bridge = fakeBridge({}, async (action) => {
		if (action === "window.candidates") return { windows: CANDIDATES };
		throw {
			details: {
				error: {
					class: "tab_not_found",
					message:
						"the selected window changed before attach; run /chrome attach again",
				},
			},
		};
	});
	const target = {
		get: vi.fn(() => undefined),
		set: vi.fn(),
		clear: vi.fn(),
	};
	const { run } = commandOf(bridge, { target });
	await run("on");
	const { ui } = attachUi(SECOND_LABEL, true);

	const text = await run("attach", { sessionKey: "s1", ui });

	expect(text).toBe(
		"tab_not_found: the selected window changed before attach; run /chrome attach again",
	);
	expect(target.set).not.toHaveBeenCalled();
});
