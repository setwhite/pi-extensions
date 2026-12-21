import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubChrome, uninstallChrome } from "./input/chrome-stub.ts";

const transportMock = vi.hoisted(() => ({
	startTransport: vi.fn(() => ({
		stop: () => undefined,
		done: Promise.resolve(),
	})),
	ensurePortDefault: vi.fn(async () => undefined),
}));

vi.mock("../../browser-extension/background/transport.js", () => transportMock);

const EXTENSION_DIR = fileURLToPath(
	new URL("../../browser-extension/", import.meta.url),
);

interface Manifest {
	version: string;
	background: { service_worker: string; type?: string };
	permissions: string[];
	host_permissions: string[];
}

function readManifest(): Manifest {
	return JSON.parse(
		readFileSync(join(EXTENSION_DIR, "manifest.json"), "utf8"),
	) as Manifest;
}

beforeEach(() => {
	// 入口里的 1 秒保活定时器不必在测试里真跑。
	vi.spyOn(globalThis, "setInterval").mockReturnValue(
		0 as unknown as ReturnType<typeof setInterval>,
	);
});

afterEach(() => {
	uninstallChrome();
	vi.restoreAllMocks();
});

describe("扩展清单", () => {
	it("AC2: background 以 ES module 加载 index.js", () => {
		const manifest = readManifest();

		expect(manifest.background.type).toBe("module");
		expect(manifest.background.service_worker).toBe("background/index.js");
	});

	it("AC3: permissions 含六个必需权限", () => {
		expect(readManifest().permissions).toEqual(
			expect.arrayContaining([
				"debugger",
				"scripting",
				"tabs",
				"storage",
				"alarms",
				"webNavigation",
			]),
		);
	});

	it("manifest 版本与 package.json 一致，握手才比得出版本不匹配", () => {
		const manifest = readManifest();
		const pkg = JSON.parse(
			readFileSync(join(EXTENSION_DIR, "..", "package.json"), "utf8"),
		) as { version: string };

		expect(manifest.version).toBe(pkg.version);
	});

	it("AC4: host_permissions 覆盖桥的默认端口 17318，且不写死端口", () => {
		const patterns = readManifest().host_permissions;

		// 不写端口就匹配全部端口，bridge.port 改了也不用重装扩展。
		expect(patterns).toContain("http://127.0.0.1/*");
		for (const pattern of patterns)
			expect(pattern).not.toMatch(/^http:\/\/127\.0\.0\.1:\d+/);
	});
});

describe("background 入口", () => {
	it("AC5: 挂 chrome 桩后能加载，并注册了 chrome.alarms.onAlarm", async () => {
		const chrome = stubChrome();

		const entry = new URL(
			"../../browser-extension/background/index.js",
			import.meta.url,
		);
		await expect(import(entry.href)).resolves.toBeDefined();

		expect(chrome.alarms.onAlarm.addListener).toHaveBeenCalledTimes(1);
		expect(chrome.windows.onRemoved.addListener).toHaveBeenCalledTimes(1);

		// 唤醒后把 alarm 续上，service worker 下次还能再醒。
		const listener = chrome.alarms.onAlarm.addListener.mock.calls[0]?.[0] as
			| ((alarm: { name: string }) => void)
			| undefined;
		if (listener === undefined) throw new Error("no alarm listener");
		chrome.alarms.create.mockClear();
		listener({ name: "pi-browser-use:poll" });
		expect(chrome.alarms.create).toHaveBeenCalledTimes(1);
	});
});

describe("background 入口报版本", () => {
	it("入口把 manifest 的版本交给轮询，桥才比得出版本不匹配", async () => {
		const chrome = stubChrome({ version: "9.9.9" });

		vi.resetModules();
		await import(
			new URL("../../browser-extension/background/index.js", import.meta.url)
				.href
		);
		const onInstalled = chrome.runtime.onInstalled.addListener.mock
			.calls[0]?.[0] as (() => void) | undefined;
		if (onInstalled === undefined) throw new Error("no onInstalled listener");
		onInstalled();

		expect(transportMock.startTransport).toHaveBeenCalledWith(
			expect.objectContaining({ version: "9.9.9" }),
		);
	});

	it("首次安装写入默认端口，然后照常起轮询", async () => {
		const chrome = stubChrome();

		vi.resetModules();
		await import(
			new URL("../../browser-extension/background/index.js", import.meta.url)
				.href
		);
		const onInstalled = chrome.runtime.onInstalled.addListener.mock
			.calls[0]?.[0] as (() => void) | undefined;
		if (onInstalled === undefined) throw new Error("no onInstalled listener");
		onInstalled();

		expect(transportMock.ensurePortDefault).toHaveBeenCalledTimes(1);
		expect(transportMock.startTransport).toHaveBeenCalled();
	});
});

describe("台账随浏览器会话作废", () => {
	it("AC5: 浏览器启动时作废旧 target 与窗口台账，别的键留着", async () => {
		const chrome = stubChrome({
			storage: {
				"target.tabId.s1": 5,
				"target.owned.s1": [5],
				"target.attachedWindow.s1": { windowId: 8 },
				"tabs.windowId.s1": 9,
				"capture.logs.5": { console: [] },
			},
		});

		vi.resetModules();
		await import(
			new URL("../../browser-extension/background/index.js", import.meta.url)
				.href
		);
		const onStartup = chrome.runtime.onStartup.addListener.mock.calls[0]?.[0] as
			| (() => Promise<void>)
			| undefined;
		if (onStartup === undefined) throw new Error("no onStartup listener");
		await onStartup();

		const stored = chrome.storage.session.get as unknown as (
			key: null,
		) => Promise<Record<string, unknown>>;
		expect(await stored(null)).toStrictEqual({
			"capture.logs.5": { console: [] },
		});
	});
});

describe("日志捕获", () => {
	it("AC9: 入口注册了 webNavigation.onCommitted，权限来自 manifest", async () => {
		const chrome = stubChrome();

		vi.resetModules();
		await import(
			new URL("../../browser-extension/background/index.js", import.meta.url)
				.href
		);

		expect(chrome.webNavigation.onCommitted.addListener).toHaveBeenCalledTimes(
			1,
		);
		expect(readManifest().permissions).toContain("webNavigation");
	});
});
