/**
 * 真浏览器冒烟：连一个已开着、已装好扩展的浏览器，跑导航、点击、截屏。
 * 为什么这么跑见 docs/ARCHITECTURE.md §3。
 */

import { readFile, stat } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { Bridge } from "../../src/bridge/index.ts";
import { INSTALL_STEPS } from "../../src/commands/index.ts";
import { HOST_VERSION, loadConfig } from "../../src/config/index.ts";
import {
	createExecutors,
	type Executors,
	type SessionTarget,
} from "../../src/tools/exec/index.ts";
import type { ToolResult } from "../../src/tools/result.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
const SESSION = "e2e-smoke";
/** 等扩展醒来的时限：要跨过一个 alarm 周期，周期长度见 docs/specs/0001-tool-surface.md。 */
const CONNECT_TIMEOUT_MS = 90_000;

const TYPES = new Map([
	[".html", "text/html; charset=utf-8"],
	[".css", "text/css; charset=utf-8"],
	[".js", "text/javascript; charset=utf-8"],
]);

let server: Server;
let origin: string;
let bridge: Bridge;
let executors: Executors;
let extensionReady: Promise<void> | undefined;

beforeAll(async () => {
	server = createServer(async (request, response) => {
		const name =
			(request.url ?? "/") === "/"
				? "01-is-trusted-click.html"
				: (request.url ?? "").slice(1);
		const file = resolve(join(FIXTURES, name));
		if (!file.startsWith(FIXTURES)) {
			response.writeHead(404);
			response.end();
			return;
		}
		try {
			const body = await readFile(file);
			response.writeHead(200, {
				"content-type": TYPES.get(extname(name)) ?? "application/octet-stream",
			});
			response.end(body);
		} catch {
			response.writeHead(404);
			response.end();
		}
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

	const config = loadConfig(getAgentDir());
	bridge = new Bridge({ port: config.bridge.port, hostVersion: HOST_VERSION });
	await bridge.start();
	let target: number | undefined;
	const sessionTarget: SessionTarget = {
		get: () => target,
		set: (id) => {
			target = id;
		},
		clear: () => {
			target = undefined;
		},
	};
	executors = createExecutors({ bridge, config, target: sessionTarget });
});

afterAll(async () => {
	if (bridge !== undefined) {
		try {
			await bridge.send(
				"automation.cleanup",
				{ sessionKey: SESSION, closeOwnTabs: true },
				{ timeoutMs: 5_000 },
			);
		} catch (cause) {
			console.warn("e2e: could not close the automation tab:", cause);
		}
		await bridge.stop();
	}
	if (server !== undefined)
		await new Promise<void>((resolve) => server.close(() => resolve()));
});

it("AC5: 导航到本地挑战页", async () => {
	await ready();
	const result = await run({ action: "navigate", url: `${origin}/` });

	expect(textOf(result)).toBe(`ok: navigate ${origin}/`);
	expect(detailsOf(result).ok).toBe(true);
});

it("AC5: click 点 #go，页面判定 PASS", async () => {
	await openChallenge();
	const click = await run({ action: "click", selector: "#go" });
	expect(textOf(click).split("\n")[0]).toBe("ok: click selector=#go");
	await waitVisible();

	const verdict = await run({
		action: "eval",
		js: 'document.getElementById("__verdict").textContent',
	});
	expect(detailsOf(verdict).value).toBe("PASS");
});

it("AC5: type 发出成对的 keydown/keyup，Ctrl+A 全选", async () => {
	await openChallenge();
	await run({
		action: "eval",
		js: `(() => {
			const input = document.createElement("textarea");
			input.id = "__kbd";
			document.body.append(input);
			input.focus();
			globalThis.__kbd = { down: 0, up: 0, ctrlUp: 0, keys: [] };
			input.addEventListener("keydown", (event) => {
				globalThis.__kbd.down += 1;
				globalThis.__kbd.keys.push(event.key);
			});
			input.addEventListener("keyup", (event) => {
				globalThis.__kbd.up += 1;
				globalThis.__kbd.keys.push(event.key);
				if (event.key === "Control") globalThis.__kbd.ctrlUp += 1;
			});
			return "ok";
		})()`,
	});

	const typed = await run({
		action: "type",
		text: "ab",
		replace: true,
		per_char: true,
	});
	expect(textOf(typed).split("\n")[0]).toBe("ok: type");
	const afterType = await readKbd();
	expect(afterType.value).toBe("ab");
	expect(afterType.up).toBe(afterType.down);
	expect(afterType.down).toBeGreaterThanOrEqual(5);
	expect(
		afterType.keys.filter((key) => key === "a").length,
	).toBeGreaterThanOrEqual(2);

	const pressed = await run({ action: "press", key: "Ctrl+A" });
	expect(textOf(pressed)).toBe("ok: press Ctrl+A");
	const selected = await readKbd();
	expect([selected.start, selected.end]).toEqual([0, 2]);
	expect(selected.ctrlUp).toBeGreaterThanOrEqual(1);
});

it("AC5: shadow root 里的元素采得到，ref 也点得动", async () => {
	await ready();
	const nav = await run({
		action: "navigate",
		url: `${origin}/02-shadow-heavy.html`,
	});
	expect(textOf(nav)).toBe(`ok: navigate ${origin}/02-shadow-heavy.html`);

	// 先采一次：页面脚本由扩展注入，后面的 eval 才能量到同一份 collect。
	const seen = await executors.execute(
		"chrome_see",
		{ mode: "refs", maxElements: 200 },
		SESSION,
	);
	const line = textOf(seen)
		.split("\n")
		.find((row) => /button "Open \d+"/.test(row));
	expect(line, textOf(seen).slice(0, 400)).toBeDefined();
	const ref = line?.trim().split(" ")[0];

	const timed = await run({
		action: "eval",
		js: `(() => {
			const page = globalThis.__piChromeSnapshotPage;
			page.collect();
			const started = performance.now();
			const collected = page.collect();
			return {
				ms: Math.round(performance.now() - started),
				elements: collected.elements.length,
				bodyChars: collected.bodyText.length,
			};
		})()`,
	});
	const measured = detailsOf(timed).value as {
		ms: number;
		elements: number;
		bodyChars: number;
	};
	console.log(
		`shadow 采集：${measured.elements} 个元素，${measured.bodyChars} 字正文，${measured.ms} ms`,
	);
	expect(measured.elements).toBeGreaterThan(900);
	expect(measured.ms).toBeLessThan(3_000);

	const clicked = await run({ action: "click", ref });
	expect(detailsOf(clicked).ok).toBe(true);
	const verdict = await run({ action: "eval", js: "globalThis.__clicked" });
	expect(String(detailsOf(verdict).value)).toMatch(/^Open \d+$/);
});

it("AC5: 截屏落盘且文件存在", async () => {
	await openChallenge();
	const result = await executors.execute(
		"chrome_vision",
		{ full: false },
		SESSION,
	);
	const saved = detailsOf(result).path;
	expect(textOf(result)).toContain("Saved ");
	expect(typeof saved, textOf(result)).toBe("string");
	expect((await stat(saved as string)).size).toBeGreaterThan(0);
});

it("同源 iframe：用 ref 滚动子框容器，再点击被裁掉的按钮", async () => {
	await ready();
	await run({ action: "navigate", url: `${origin}/` });
	const setup = await run({
		action: "eval",
		js: `(() => {
		const frame = document.createElement("iframe");
		frame.style.cssText="position:fixed;left:50px;top:20px;width:260px;height:130px;border:5px solid;z-index:9999";
		document.body.append(frame);
		const doc=frame.contentDocument;
		doc.body.innerHTML='<section tabindex="0" aria-label="Panel" style="height:100px;overflow:auto"><div style="height:500px"></div><button>FrameSubmit</button></section>';
		doc.querySelector("button").onclick=event=>{window.__frameClicked=event.isTrusted};
		return true;
	})()`,
	});
	expect(detailsOf(setup).value, textOf(setup)).toBe(true);
	const seen = await executors.execute("chrome_see", {}, SESSION);
	const elements = detailsOf(seen).elements as { name: string; ref: string }[];
	const panel = elements.find((e) => e.name === "Panel");
	const button = elements.find((e) => e.name === "FrameSubmit");
	expect(panel, textOf(seen)).toBeDefined();
	expect(button, textOf(seen)).toBeDefined();
	const scrolled = await run({ action: "scroll", ref: panel?.ref, dy: 80 });
	expect(detailsOf(scrolled).ok, textOf(scrolled)).toBe(true);
	expect(
		detailsOf(
			await run({
				action: "eval",
				js: 'document.querySelector("iframe").contentDocument.querySelector("section").scrollTop',
			}),
		).value,
	).toBe(80);
	const clicked = await run({ action: "click", ref: button?.ref });
	expect(detailsOf(clicked).ok, textOf(clicked)).toBe(true);
	expect(
		detailsOf(await run({ action: "eval", js: "window.__frameClicked" })).value,
	).toBe(true);
});

it("隐藏页滚动后仍隐藏，实际位移等于请求值", async () => {
	await ready();
	const page = await executors.execute(
		"chrome_tab",
		{ action: "new" },
		SESSION,
	);
	const tab = String((detailsOf(page).result as { id: number }).id);
	await run({ action: "navigate", tab, url: `${origin}/` });
	const probe = async (js: string) =>
		detailsOf(await run({ action: "eval", tab, js })).value;
	expect(
		await probe(`(() => {
		document.documentElement.style.cssText="overflow:auto;scroll-behavior:smooth";
		document.body.style.cssText="height:5000px;width:5000px";
		return scrollY;
	})()`),
	).toBe(0);
	await executors.execute("chrome_tab", { action: "new" }, SESSION);
	expect(await probe("document.visibilityState")).toBe("hidden");
	const result = await run({ action: "scroll", tab, dx: 40, dy: 300 });
	expect(detailsOf(result).ok, textOf(result)).toBe(true);
	expect(await probe("[document.visibilityState,scrollX,scrollY]")).toEqual([
		"hidden",
		40,
		300,
	]);
});

let opened: Promise<void> | undefined;

/** 切换到挑战页。窗口可能仍被遮挡，由输入路径在需要时启用焦点模拟。 */
function openChallenge(): Promise<void> {
	opened ??= (async () => {
		await ready();
		const nav = await run({ action: "navigate", url: `${origin}/` });
		expect(textOf(nav)).toBe(`ok: navigate ${origin}/`);
		const listed = await executors.execute(
			"chrome_tab",
			{ action: "list" },
			SESSION,
		);
		const tabs = (detailsOf(listed).tabs ?? []) as { id: number }[];
		const other = await executors.execute(
			"chrome_tab",
			{ action: "new" },
			SESSION,
		);
		expect(other.isError).toBeUndefined();
		expect(detailsOf(other)).toMatchObject({
			result: { active: true },
		});
		const switched = await executors.execute(
			"chrome_tab",
			{ action: "switch", tab: String(tabs[0]?.id) },
			SESSION,
		);
		expect(switched.isError).toBeUndefined();
		expect(detailsOf(switched)).toMatchObject({
			result: { id: tabs[0]?.id, active: true, url: `${origin}/` },
		});
		expect(textOf(switched)).toBe(
			`ok: switch ${tabs[0]?.id} active [PENDING] is-trusted-click ${origin}/`,
		);
	})();
	return opened;
}

/** 只等一次：三条 AC5 共用同一个承诺，没连上时只等一个超时。 */
function ready(): Promise<void> {
	extensionReady ??= requireExtension(bridge);
	return extensionReady;
}

async function requireExtension(bridge: Bridge): Promise<void> {
	const deadline = Date.now() + CONNECT_TIMEOUT_MS;
	for (;;) {
		const status = await bridge.describe();
		// 认身份只认 extensionVersion，理由见 docs/ARCHITECTURE.md §3。
		if (status.connected && status.extensionVersion !== undefined) return;
		if (Date.now() >= deadline)
			throw new Error(
				`extension_missing: the browser extension is not connected\n${INSTALL_STEPS}`,
			);
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
}

/** 在可信输入后检查页面可见性，不要求切换标签时窗口就已经在前台。 */
async function waitVisible(): Promise<void> {
	const deadline = Date.now() + 5_000;
	let state: unknown;
	while (Date.now() < deadline) {
		const result = await run({
			action: "eval",
			js: "document.visibilityState",
		});
		state = detailsOf(result).value;
		if (state === "visible") return;
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
	throw new Error(
		`the challenge tab reports visibilityState ${String(state)}; bring the browser window to the front and rerun`,
	);
}

function run(params: Record<string, unknown>): Promise<ToolResult> {
	return executors.execute("chrome_act", params, SESSION);
}

function textOf(result: ToolResult): string {
	return result.content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join("\n");
}

function detailsOf(result: ToolResult): Record<string, unknown> {
	return result.details;
}

interface KbdState {
	down: number;
	up: number;
	ctrlUp: number;
	keys: string[];
	value: string;
	start: number;
	end: number;
}

async function readKbd(): Promise<KbdState> {
	const result = await run({
		action: "eval",
		js: `(() => {
			const input = document.getElementById("__kbd");
			return JSON.stringify({
				...globalThis.__kbd,
				value: input.value,
				start: input.selectionStart,
				end: input.selectionEnd,
			});
		})()`,
	});
	return JSON.parse(String(detailsOf(result).value)) as KbdState;
}
