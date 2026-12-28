import { readdirSync, readFileSync } from "node:fs";

import { afterEach, expect, it, vi } from "vitest";
import { buildConfig } from "../../../src/config/validate.ts";
import type { Snapshot } from "../../../src/format/index.ts";
import { render } from "../../../src/tools/browser/page.ts";
import { nth } from "../../helpers/nth.ts";
import {
	extensionUrl,
	stubChrome,
	uninstallChrome,
} from "../input/chrome-stub.ts";
import { append, el, loadSnapshotPage, PAGE_SOURCE } from "./fake-page.ts";

interface SnapshotOptions {
	mode?: string;
	query?: string | string[];
	maxElements?: number;
	textChars?: number;
}

interface SnapshotModule {
	markBaseline: (tabId: number) => Promise<unknown>;
	changesSince: (
		tabId: number,
		baseline: unknown,
		payload?: unknown,
	) => Promise<unknown>;
	snapshotPage: (params: {
		tabId: number;
		mode?: string;
		overview?: number;
		query?: string | string[];
		offset?: number;
		limit?: number;
		ref?: string;
		selector?: string;
		maxElements?: number;
		textChars?: number;
	}) => Promise<Record<string, unknown>>;
	snapshotFromPayload: (
		tabId: number,
		payload: unknown,
		options: SnapshotOptions,
	) => Promise<Record<string, unknown>>;
	collectPage: (tabId: number) => Promise<Record<string, unknown>>;
}

const PAGE_GLOBAL = globalThis as { __piChromeSnapshotPage?: unknown };

async function loadSnapshot(): Promise<SnapshotModule> {
	return (await import(extensionUrl("page/snapshot.js"))) as SnapshotModule;
}

/** 把假页面的采集对象挂到全局，让包装层真的调到它。 */
function mountPage(body: ReturnType<typeof el>): void {
	PAGE_GLOBAL.__piChromeSnapshotPage = loadSnapshotPage({ body }).page;
}

/** 执行 executeScript：注入文件返回空，函数调用就真跑一次。 */
const runInPage = (spec: Record<string, unknown>) =>
	spec.files
		? []
		: [
				{
					result: (spec.func as (...args: unknown[]) => unknown)(
						...(spec.args as unknown[]),
					),
				},
			];

afterEach(() => {
	uninstallChrome();
	vi.unstubAllGlobals();
	vi.resetModules();
	delete PAGE_GLOBAL.__piChromeSnapshotPage;
});

it("300 个控件和长标题下，query 单一命中不超过 300 字，无命中不超过 150 字", async () => {
	const buttons = Array.from({ length: 300 }, (_, i) =>
		el("button", {}, [i === 299 ? "Checkout" : `Buy ${i}`]),
	);
	PAGE_GLOBAL.__piChromeSnapshotPage = loadSnapshotPage({
		title: "Long title ".repeat(300),
		url: `https://example.test/${"a".repeat(500)}`,
		body: el("body", {}, buttons),
	}).page;
	stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();
	const { output } = buildConfig({}, "/tmp", []);
	const read = async (query: string) =>
		render(
			(await module.snapshotPage({
				tabId: 316,
				query,
				maxElements: 80,
				textChars: 4000,
			})) as unknown as Snapshot,
			output,
		);
	const hit = await read("Checkout");
	const miss = await read("Refund");
	expect(hit).toMatch(/@\w+e300 button Checkout/);
	expect(hit).toContain("Checkout");
	expect(hit.length).toBeLessThanOrEqual(300);
	expect(miss).toContain('no element matched query "Refund"');
	expect(miss.length).toBeLessThanOrEqual(150);
});

it("AC4: 同一元素连续两次快照得到同一 ref", () => {
	const button = el("button", {}, ["Save"]);
	const page = loadSnapshotPage({ body: el("body", {}, [button]) });

	const first = page.collect();
	const second = page.collect();

	expect(nth(first.elements, 0).ref).toBe(nth(second.elements, 0).ref);
});

it("AC4: 新元素拿更大的 ref，删掉的元素 ref 不复用", () => {
	const button = el("button", {}, ["Save"]);
	const body = el("body", {}, [button]);
	const page = loadSnapshotPage({ body });

	const first = page.collect();
	append(body, el("a", { attrs: { href: "/next" } }, ["Next"]));
	const second = page.collect();
	body.childNodes.shift();
	const third = page.collect();

	expect(nth(second.elements, 1).ref).not.toBe(nth(first.elements, 0).ref);
	const refNumber = (ref: string) => Number(/e(\d+)$/.exec(ref)?.[1]);
	expect(refNumber(nth(second.elements, 1).ref)).toBeGreaterThan(
		refNumber(nth(first.elements, 0).ref),
	);
	expect(nth(third.elements, 0).ref).toBe(nth(second.elements, 1).ref);
	expect(nth(third.elements, 0).ref).not.toBe(nth(first.elements, 0).ref);
});

it("深查只在元素不在视口内时滚动，refs 深查不滚", () => {
	const far = el("button", { rect: { x: 0, y: 900, width: 100, height: 20 } }, [
		"Far",
	]);
	const near = el("button", { rect: { x: 0, y: 10, width: 100, height: 20 } }, [
		"Near",
	]);
	const page = loadSnapshotPage({ body: el("body", {}, [far, near]) });
	const [farRef, nearRef] = page
		.collect()
		.elements.map((element) => element.ref);

	page.page.inspect({ ref: farRef });
	expect(far.scrollCalls).toBe(0);

	page.page.inspect({ ref: farRef, scroll: true });
	expect(far.scrollCalls).toBe(1);

	// 已经看得见时不动页面：滚动是副作用，拖动两端的坐标不能被它改掉。
	page.page.inspect({ ref: nearRef, scroll: true });
	expect(near.scrollCalls).toBe(0);
});

it("ref 指向的元素已经掉出文档时报 stale，不拿旧坐标去点", () => {
	const button = el("button", {}, ["Save"]);
	const page = loadSnapshotPage({ body: el("body", {}, [button]) });
	const [ref] = page.collect().elements.map((element) => element.ref);
	button.isConnected = false;

	expect(() => page.page.inspect({ ref })).toThrow(
		`ref ${ref} is stale; take a new snapshot`,
	);
});

it("open shadow root 里的元素进清单，ref 也能定位到它", () => {
	// 组件把按钮放进 shadow root，不进去只能看到一个空壳。
	const reply = el("button", {}, ["Reply"]);
	const page = loadSnapshotPage({
		body: el("body", {}, [
			el("bili-comments", { shadowChildren: [reply] }),
			el("p", {}, ["light text"]),
		]),
	});

	const collected = page.collect();
	const found = collected.elements.find((element) => element.name === "Reply");

	expect(found).toBeDefined();
	expect(
		page.page.inspect({ ref: found?.ref, scroll: true }).element.name,
	).toBe("Reply");
	expect(collected.bodyText).toContain("Reply");
});

it("shadow root 里的隐藏元素照样跳过，嵌套两层也进去", () => {
	const page = loadSnapshotPage({
		body: el("body", {}, [
			el("bili-comments", {
				shadowChildren: [
					el("bili-comment-renderer", {
						shadowChildren: [
							el("style", {}, [".hidden-by-css {}"]),
							el("button", {}, ["Like"]),
							el("button", { visible: false }, ["Hidden"]),
						],
					}),
				],
			}),
		]),
	});

	const collected = page.collect();

	expect(collected.elements.map((element) => element.name)).toContain("Like");
	expect(collected.elements.map((element) => element.name)).not.toContain(
		"Hidden",
	);
	expect(collected.bodyText).toContain("Like");
	expect(collected.bodyText).not.toContain("hidden-by-css");
	expect(collected.bodyText).not.toContain("Hidden");
});

it("shadow root 里的元素不认 selector，报错指出要用快照的 ref", () => {
	const page = loadSnapshotPage({
		body: el("body", {}, [
			el("bili-comments", {
				shadowChildren: [el("button", { attrs: { id: "reply" } }, ["Reply"])],
			}),
		]),
	});

	expect(() => page.page.inspect({ selector: "#reply" })).toThrow(
		"selector matched no element: #reply; shadow DOM content needs a ref from the snapshot",
	);
});

it("AC6: 页面没装上全局时抛错，消息里有名字", async () => {
	const stub = stubChrome({
		executeScript: runInPage,
	});
	mountPage(el("body", {}, [el("button", {}, ["Save"])]));
	delete PAGE_GLOBAL.__piChromeSnapshotPage;

	await expect(
		loadSnapshot().then((module) =>
			module.snapshotPage({ tabId: 301, maxElements: 80, textChars: 18_000 }),
		),
	).rejects.toThrow("__piChromeSnapshotPage");
	const call = nth(stub.scripting.executeScript.mock.calls, 0);
	expect(call[0].files).toEqual(["page/snapshot.js"]);
});

it("AC2: refs 有元素时不重复正文摘要，最多 80 个元素", async () => {
	const body = el("body");
	for (let index = 0; index < 100; index += 1)
		append(body, el("button", {}, [`Action ${index}`]));
	append(body, el("p", {}, ["x".repeat(900)]));
	mountPage(body);
	stubChrome({ executeScript: runInPage });

	const result = await loadSnapshot().then((module) =>
		module.snapshotPage({ tabId: 302, maxElements: 80, textChars: 18_000 }),
	);

	expect(result.elements as unknown[]).toHaveLength(80);
	expect(result).not.toHaveProperty("summary");
	expect(result).not.toHaveProperty("text");
	expect(result).not.toHaveProperty("bodyText");
});

it("正文按块过滤再分页，保留行内文字，上限来自配置", async () => {
	mountPage(
		el("body", {}, [
			el("h1", {}, ["Private heading"]),
			el("p", {}, ["Fee", el("span", {}, ["USD"])]),
			el("div", {}, ["not relevant"]),
			el("p", {}, ["fee CNY"]),
		]),
	);
	stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();
	const options = {
		tabId: 910,
		mode: "text",
		query: "FEE",
		limit: 99,
		textChars: 8,
		maxElements: 80,
	};
	const first = await module.snapshotPage(options);
	expect(first).toMatchObject({
		text: "Fee USD\n",
		nextOffset: 8,
		truncated: true,
	});
	const last = await module.snapshotPage({ ...options, offset: 8 });
	expect(last).toMatchObject({ text: "fee CNY", truncated: false });
	expect(last).not.toHaveProperty("nextOffset");
});

it("AC3: text 模式标题树在前，正文不超过 textChars", async () => {
	const body = el("body", {});
	append(body, el("h1", {}, ["Title"]));
	append(body, el("p", {}, ["y".repeat(200)]));
	mountPage(body);
	stubChrome({ executeScript: runInPage });

	const result = await loadSnapshot().then((module) =>
		module.snapshotPage({
			tabId: 303,
			mode: "text",
			maxElements: 80,
			textChars: 100,
		}),
	);
	const out = String(result.text);
	const bodyText = out.split("\n").slice(1).join("\n");

	expect(out.startsWith("# Title")).toBe(true);
	expect(out.indexOf("# Title")).toBeLessThan(out.indexOf("yyy"));
	expect(bodyText).toHaveLength(100);
	expect(result.truncated).toBe(true);
});

it("AC3: text 模式正文不超过上限", async () => {
	const body = el("body", {});
	append(body, el("p", {}, ["y".repeat(40_000)]));
	mountPage(body);
	stubChrome({ executeScript: runInPage });

	const result = await loadSnapshot().then((module) =>
		module.snapshotPage({
			tabId: 304,
			mode: "text",
			maxElements: 80,
			textChars: 30_000,
		}),
	);

	expect(String(result.text)).toHaveLength(30_000);
	expect(result.truncated).toBe(true);
	expect(result.elements).toBeUndefined();
});

it("AC5: query 整词命中的元素排第一并过滤掉不相关的", async () => {
	const body = el("body", {});
	append(body, el("button", {}, ["Save settings"]));
	append(body, el("button", {}, ["Delete"]));
	append(body, el("button", {}, ["Save"]));
	mountPage(body);
	stubChrome({ executeScript: runInPage });

	const result = await loadSnapshot().then((module) =>
		module.snapshotPage({
			tabId: 305,
			maxElements: 80,
			textChars: 18_000,
			query: "save",
		}),
	);
	const names = (result.elements as Array<{ name: string }>).map(
		(element) => element.name,
	);

	expect(names[0]).toBe("Save");
	expect(names).not.toContain("Delete");
});

it("query 数组匹配任一关键词，refs 结果只给链接 href", async () => {
	const body = el("body", {});
	append(body, el("button", {}, ["Save settings"]));
	append(body, el("button", {}, ["Delete"]));
	append(body, el("a", { attrs: { href: "/next" } }, ["Next"]));
	append(body, el("button", {}, ["Next page"]));
	mountPage(body);
	stubChrome({ executeScript: runInPage });

	const result = await loadSnapshot().then((module) =>
		module.snapshotPage({
			tabId: 315,
			maxElements: 80,
			textChars: 18_000,
			query: ["save", "NEXT"],
		}),
	);
	const elements = result.elements as Array<{
		tag: string;
		name: string;
		href?: string;
	}>;
	expect(elements.map((element) => element.name)).toContain("Save settings");
	expect(elements.map((element) => element.name)).not.toContain("Delete");
	const link = elements.find((element) => element.tag === "a");
	expect(link).toMatchObject({ href: "https://example.test/next" });
	expect(
		elements.filter((element) => element.tag !== "a" && element.href),
	).toHaveLength(0);
});

it("AC7: 位置移动不算变化", async () => {
	const button = el("button", {}, ["Save"]);
	mountPage(el("body", {}, [button]));
	stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();
	await module.snapshotPage({ tabId: 306, maxElements: 80, textChars: 18_000 });

	Object.assign(button, { rect: { x: 500, y: 400, width: 10, height: 10 } });
	const result = await module.snapshotPage({
		tabId: 306,
		mode: "changes",
		maxElements: 80,
		textChars: 18_000,
	});
	const changes = result.changes as {
		added: number;
		removed: number;
		updated: number;
		lines: string[];
	};

	expect(changes).toMatchObject({ added: 0, removed: 0, updated: 0 });
	expect(changes.lines ?? []).toEqual([]);
});

it("AC8: 第一次快照的 changes 为空并注明没有上一次", async () => {
	mountPage(el("body", {}, [el("button", {}, ["Save"])]));
	stubChrome({ executeScript: runInPage });

	const result = await loadSnapshot().then((module) =>
		module.snapshotPage({
			tabId: 307,
			mode: "changes",
			maxElements: 80,
			textChars: 18_000,
		}),
	);
	const changes = result.changes as {
		added: number;
		lines?: string[];
		note?: string;
	};

	expect(changes.added).toBe(0);
	expect(changes.lines ?? []).toEqual([]);
	expect(changes.note).toBe("no previous snapshot");
});

it("动作变更只比较动作前后，不消耗上一次快照以来的变化", async () => {
	const body = el("body", {}, [el("button", {}, ["Save"])]);
	mountPage(body);
	stubChrome({ executeScript: runInPage });
	const { snapshotPage, markBaseline, changesSince } = await loadSnapshot();
	const params = { tabId: 308, maxElements: 80, textChars: 18_000 };
	await snapshotPage(params);
	append(body, el("button", {}, ["Async"]));

	const beforeAction = await markBaseline(params.tabId);
	append(body, el("button", {}, ["New"]));
	const changes = (await changesSince(params.tabId, beforeAction)) as {
		added: number;
		removed: number;
		updated: number;
		lines?: string[];
	};
	expect(changes).toMatchObject({ added: 1, removed: 0, updated: 0 });
	expect(changes.lines).toHaveLength(1);
	expect(changes.lines?.[0]).toContain('button "New"');
	const snapshot = await snapshotPage({ ...params, mode: "changes" });
	expect(snapshot.changes).toMatchObject({ added: 2, removed: 0, updated: 0 });
});

it("AC8: 基线按标签页保存，跨 mode 切换保留", async () => {
	mountPage(el("body", {}, [el("button", {}, ["Save"])]));
	stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();
	await module.snapshotPage({ tabId: 308, maxElements: 80, textChars: 18_000 });
	await module.snapshotPage({
		tabId: 308,
		mode: "text",
		maxElements: 80,
		textChars: 18_000,
	});

	const result = await module.snapshotPage({
		tabId: 308,
		mode: "changes",
		maxElements: 80,
		textChars: 18_000,
	});
	const changes = result.changes as { added: number; updated: number };

	expect(changes).toMatchObject({ added: 0, updated: 0 });
});

it("AC9: 同时给 ref 与 selector 时以 ref 为准", async () => {
	mountPage(el("body", {}, [el("button", {}, ["Save"])]));
	stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();
	const first = await module.snapshotPage({
		tabId: 309,
		maxElements: 80,
		textChars: 18_000,
	});
	const ref = nth(first.elements as Array<{ ref: string }>, 0).ref;

	const result = await module.snapshotPage({
		tabId: 309,
		ref,
		selector: "#missing",
		maxElements: 80,
		textChars: 18_000,
	});

	expect((result.element as { ref: string }).ref).toBe(ref);
});

it("AC10: changes 不超过 600 字符，超出时末行注明丢弃条数", async () => {
	const body = el("body");
	mountPage(body);
	stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();
	await module.snapshotPage({ tabId: 310, maxElements: 80, textChars: 18_000 });

	for (let index = 0; index < 40; index += 1)
		append(body, el("button", {}, [`Long action name ${index}`]));
	const result = await module.snapshotPage({
		tabId: 310,
		mode: "changes",
		maxElements: 80,
		textChars: 18_000,
	});
	const changes = result.changes as {
		added: number;
		removed: number;
		updated: number;
		lines: string[];
	};
	const lines = changes.lines;
	const kept = lines.length - 1;
	const header = `changed: +${changes.added} -${changes.removed} ~${changes.updated}`;
	const rendered = [header, ...lines.map((line) => `  ${line}`)].join("\n");

	expect(lines.join("\n").length).toBeLessThanOrEqual(600);
	expect(rendered.length).toBeLessThanOrEqual(600);
	expect(kept).toBeLessThanOrEqual(20);
	expect(lines.at(-1)).toBe(`note: ${40 - kept} more changes dropped`);
});

it("AC11: 注入目录的脚本自包含", () => {
	const dir = new URL("../../../browser-extension/page/", import.meta.url);
	const files = readdirSync(dir).filter((file) => file.endsWith(".js"));

	expect(files).toContain("snapshot.js");
	for (const file of files) {
		const source = readFileSync(new URL(file, dir), "utf8");
		expect(source).not.toMatch(/\b(import|export|require)\b/);
		expect(source).not.toMatch(/import\s*\(/);
	}
});

it("refs 带 hints，截断时说明还差多少", async () => {
	const body = el("body");
	mountPage(body);
	for (let index = 0; index < 10; index += 1)
		append(body, el("button", {}, [`Action ${index}`]));
	stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();

	const refs = await module.snapshotPage({
		tabId: 311,
		maxElements: 4,
		textChars: 18_000,
	});

	expect((refs.hints as string[])[0]).toContain("6 more elements omitted");
});

it("摘要与正文不含脚本、样式与隐藏子树的文本", async () => {
	const body = el("body");
	append(body, el("p", {}, ["Visible body"]));
	append(body, el("script", {}, ["SECRET_CODE"]));
	append(body, el("div", { visible: false }, ["HIDDEN_TEXT"]));
	mountPage(body);
	stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();

	const refs = await module.snapshotPage({
		tabId: 312,
		maxElements: 80,
		textChars: 18_000,
	});
	const text = await module.snapshotPage({
		tabId: 312,
		mode: "text",
		maxElements: 80,
		textChars: 18_000,
	});

	expect(String(refs.summary)).toContain("Visible body");
	expect(String(refs.summary)).not.toContain("SECRET_CODE");
	expect(String(refs.summary)).not.toContain("HIDDEN_TEXT");
	expect(String(text.text)).not.toContain("SECRET_CODE");
	expect(String(text.text)).not.toContain("HIDDEN_TEXT");
});

it("标签关掉后删掉它的基线", async () => {
	const stub = stubChrome({ executeScript: runInPage });
	mountPage(el("body", {}, [el("button", {}, ["Save"])]));
	const module = await loadSnapshot();
	await module.snapshotPage({
		tabId: 314,
		maxElements: 80,
		textChars: 18_000,
	});

	stub.emitTabRemoved(314);

	const readStored = stub.storage.session.get as unknown as (
		key: string,
	) => Promise<Record<string, unknown>>;
	expect(await readStored("snapshot.baseline.314")).toEqual({});
});

it("AC6: scripting 被拒时读源码改走 CDP 注入", async () => {
	mountPage(el("body", {}, [el("button", {}, ["Save"])]));
	const stub = stubChrome({
		scriptingError: new Error('Cannot access contents of url "https://x/".'),
		sendResults: [
			undefined,
			{
				result: {
					value: {
						ok: true,
						value: {
							title: "T",
							url: "https://x/",
							headings: [],
							elements: [],
							fields: [],
							bodyText: "",
						},
					},
				},
			},
		],
	});
	const fetched: string[] = [];
	vi.stubGlobal("fetch", async (url: string) => {
		fetched.push(String(url));
		return { text: async () => PAGE_SOURCE };
	});

	const result = await loadSnapshot().then((module) =>
		module.snapshotPage({ tabId: 313, maxElements: 80, textChars: 18_000 }),
	);
	const evaluations = stub.calls.filter(
		(call) => call.method === "Runtime.evaluate",
	);

	expect(fetched).toEqual(["chrome-extension://test/page/snapshot.js"]);
	expect(String(nth(evaluations, 0).params.expression)).toContain(
		"__piChromeSnapshotPage",
	);
	expect(result.mode).toBe("refs");
});

it("document.body 为 null 时快照返回空，不抛", () => {
	const page = loadSnapshotPage({ body: null });
	const payload = page.collect();

	expect(payload).toMatchObject({
		headings: [],
		elements: [],
		bodyText: "",
		blockedFrames: 0,
	});
	expect(payload).not.toHaveProperty("fields");
});

it("正常采集带布局与字段状态，light 采集省略布局和正文", () => {
	const accept = el("label", {}, ["Accept"]);
	const checkbox = el(
		"input",
		{ checked: true, labels: [accept], attrs: { type: "checkbox" } },
		[],
	);
	const input = el("input", {
		value: "secret",
		attrs: { type: "text", placeholder: "Name" },
	});
	const disabled = el("button", { disabled: true }, ["Send"]);
	const expanded = el("button", { expanded: true }, ["More"]);
	const option = el("option", { selected: true, attrs: { role: "option" } }, [
		"A",
	]);
	const body = el("body", {}, [
		el("h1", {}, ["Title"]),
		checkbox,
		input,
		disabled,
		expanded,
		option,
		el("p", {}, ["Body text"]),
	]);
	const page = loadSnapshotPage({ body });

	const full = page.collect();
	expect(full).not.toHaveProperty("fields");
	expect(full.blockedFrames).toBe(0);
	expect(full.headings).toContainEqual({ level: 1, text: "Title" });
	expect(full.bodyText).toContain("Body text");
	expect(
		full.elements.find((element) => element.type === "checkbox"),
	).toMatchObject({
		name: "Accept",
		role: "checkbox",
		checked: true,
	});
	const textField = full.elements.find((element) => element.type === "text");
	expect(textField).toMatchObject({
		filled: true,
		name: "Name",
		role: "textbox",
	});
	expect(textField).not.toHaveProperty("value");
	expect(
		full.elements.find((element) => element.name === "Send"),
	).toMatchObject({ disabled: true, role: "button" });
	expect(
		full.elements.find((element) => element.name === "More"),
	).toMatchObject({ expanded: true, role: "button" });
	expect(
		full.elements.find((element) => element.role === "option"),
	).toMatchObject({
		name: "A",
		selected: true,
	});
	expect(
		full.elements.find((element) => element.role === "button")?.rect,
	).toBeDefined();

	const light = page.collect({ light: true });
	expect(light).not.toHaveProperty("fields");
	expect(light).not.toHaveProperty("headings");
	expect(light).not.toHaveProperty("bodyText");
	const lightCheckbox = light.elements.find(
		(element) => element.type === "checkbox",
	);
	expect(lightCheckbox).toMatchObject({ checked: true });
	expect(lightCheckbox).not.toHaveProperty("rect");
	expect(JSON.stringify(light)).not.toContain("secret");
});

it("refs 紧凑输出只带元素，不含 fields、headings、changes", async () => {
	stubChrome({ executeScript: runInPage });
	mountPage(
		el("body", {}, [
			el("h1", {}, ["Title"]),
			el("button", {}, ["Save"]),
			el("p", {}, ["Body text"]),
		]),
	);
	const result = await loadSnapshot().then((module) =>
		module.snapshotPage({ tabId: 400, maxElements: 80, textChars: 18_000 }),
	);

	expect(result).not.toHaveProperty("fields");
	expect(result).not.toHaveProperty("headings");
	expect(result).not.toHaveProperty("changes");
	expect(result.hints).toBeUndefined();
	expect(result).not.toHaveProperty("summary");
	expect(result.elements).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ name: "Save", role: "button", tag: "button" }),
		]),
	);
});

it("query 只返回命中元素，无命中时给短提示", async () => {
	stubChrome({ executeScript: runInPage });
	mountPage(
		el("body", {}, [
			el("h1", {}, ["Title"]),
			el("button", {}, ["Save draft"]),
			el("button", {}, ["Publish"]),
			el("p", {}, ["Body text"]),
		]),
	);
	const module = await loadSnapshot();

	const matched = await module.snapshotPage({
		tabId: 401,
		maxElements: 80,
		textChars: 18_000,
		query: "publish",
	});
	expect(matched).not.toHaveProperty("summary");
	expect(matched).not.toHaveProperty("headings");
	expect(matched).not.toHaveProperty("changes");
	expect(matched.elements).toEqual([
		expect.objectContaining({ name: "Publish" }),
	]);

	const missed = await module.snapshotPage({
		tabId: 401,
		maxElements: 80,
		textChars: 18_000,
		query: "missing",
	});
	expect(missed).not.toHaveProperty("summary");
	expect(missed).not.toHaveProperty("headings");
	expect(missed).not.toHaveProperty("changes");
	expect(missed.elements).toEqual([]);
	expect(missed.hints).toEqual(['no element matched query "missing"']);
});

it("overview 在已有控件旁提供有界正文，标题留作上下文，不泄漏输入或改变普通 refs", async () => {
	stubChrome({ executeScript: runInPage });
	mountPage(
		el("body", {}, [
			el("h1", {}, ["Schedule"]),
			el("input", { value: "private", attrs: { type: "text" } }),
			el("p", { visible: false }, ["hidden"]),
			el("table", {}, [
				el("tr", {}, [el("td", {}, ["Room A"]), el("td", {}, ["12:30"])]),
			]),
			el("p", {}, ["x".repeat(600)]),
		]),
	);
	const { snapshotPage } = await loadSnapshot();
	const options = { tabId: 402, maxElements: 80, textChars: 4000 };
	const normal = await snapshotPage(options);
	expect(normal.summary).toBeUndefined();
	const preview = await snapshotPage({ ...options, overview: 300 });
	expect(preview.elements).toEqual(normal.elements);
	expect(preview.summary).toBe("# Schedule\nRoom A 12:30");
	expect(preview.summary).not.toMatch(/private|hidden/);
	expect(preview.truncated).toBe(true);
	const filtered = await snapshotPage({
		...options,
		overview: 300,
		query: "Schedule",
	});
	expect(filtered.summary).toBeUndefined();
	expect(filtered.text).not.toContain("Room A");
});

it("main 外的草稿状态可读，不带入导航、隐藏内容或输入值", async () => {
	stubChrome({ executeScript: runInPage });
	mountPage(
		el("body", {}, [
			el("nav", {}, ["Menu"]),
			el("output", {}, ["Saved 123", el("input", { value: "private" })]),
			el("output", { visible: false }, ["hidden"]),
			el("main", {}, ["Save"]),
		]),
	);
	const result = await (await loadSnapshot()).snapshotPage({
		tabId: 403,
		mode: "text",
		maxElements: 80,
		textChars: 1000,
	});
	expect(result.text).toBe("Saved 123 Save");
});

it("text 保留标题与正文，默认抽取 main", async () => {
	stubChrome({ executeScript: runInPage });
	mountPage(
		el("body", {}, [
			el("nav", {}, ["Menu"]),
			el("main", {}, [
				el("h1", {}, ["Title"]),
				el("button", {}, ["Save"]),
				el("p", {}, ["Body text"]),
			]),
		]),
	);
	const result = await loadSnapshot().then((module) =>
		module.snapshotPage({
			tabId: 402,
			mode: "text",
			maxElements: 80,
			textChars: 18_000,
		}),
	);
	expect(result).not.toHaveProperty("fields");
	expect(result.text).toContain("# Title");
	expect(result.text).toContain("Body text");
	expect(result.text).not.toContain("Menu");
	expect(result).not.toHaveProperty("elements");
});

it("changes 只报状态变化，不输出字段值", async () => {
	const checkbox = el(
		"input",
		{
			checked: false,
			labels: [el("label", {}, ["Accept"])],
			attrs: { type: "checkbox" },
		},
		[],
	);
	const input = el("input", {
		value: "",
		attrs: { type: "text", placeholder: "Name" },
	});
	const disabled = el("button", { disabled: false }, ["Send"]);
	const expanded = el("button", { expanded: false }, ["More"]);
	const option = el("option", { selected: false, attrs: { role: "option" } }, [
		"A",
	]);
	const body = el("body", {}, [checkbox, input, disabled, expanded, option]);
	const page = loadSnapshotPage({ body });
	PAGE_GLOBAL.__piChromeSnapshotPage = page.page;
	stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();
	await module.snapshotPage({
		tabId: 404,
		maxElements: 80,
		textChars: 18_000,
	});

	(checkbox as unknown as { checked?: boolean }).checked = true;
	(input as unknown as { value?: string }).value = "secret";
	disabled.disabled = true;
	(expanded as unknown as { attributes: Map<string, string> }).attributes.set(
		"aria-expanded",
		"true",
	);
	option.selected = true;

	const result = await module.snapshotPage({
		tabId: 404,
		mode: "changes",
		maxElements: 80,
		textChars: 18_000,
	});
	const changes = result.changes as {
		added: number;
		removed: number;
		updated: number;
		lines: string[];
	};
	const lines = changes.lines.join("\n");
	expect(changes).toMatchObject({ added: 0, removed: 0, updated: 5 });
	expect(lines).toContain('checkbox "Accept" checked');
	expect(lines).toContain("disabled");
	expect(lines).toContain("selected");
	expect(lines).toContain("expanded");
	expect(lines).toContain("filled");
	expect(JSON.stringify(result)).not.toContain("secret");
});

it("markBaseline 与 changesSince 走 light 采集，不推进公开基线", async () => {
	const button = el("button", {}, ["Save"]);
	const body = el("body", {}, [button]);
	const page = loadSnapshotPage({ body });
	const collectCalls: unknown[] = [];
	PAGE_GLOBAL.__piChromeSnapshotPage = {
		...page.page,
		collect: (options?: { light?: boolean }) => {
			collectCalls.push(options);
			return page.page.collect(options);
		},
	};
	const stub = stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();
	const readStored = stub.storage.session.get as unknown as (
		key: string,
	) => Promise<Record<string, unknown>>;
	const readBaseline = async () =>
		(await readStored("snapshot.baseline.405"))["snapshot.baseline.405"];

	await module.snapshotPage({
		tabId: 405,
		maxElements: 80,
		textChars: 18_000,
	});
	const publicBaseline = await readBaseline();
	collectCalls.length = 0;

	const baseline = await module.markBaseline(405);
	expect(collectCalls).toEqual([{ light: true }]);
	expect(await readBaseline()).toEqual(publicBaseline);

	append(body, el("button", {}, ["Extra"]));
	collectCalls.length = 0;
	const changes = await module.changesSince(405, baseline);
	expect(collectCalls).toEqual([{ light: true }]);
	expect(changes).toMatchObject({ added: 1, removed: 0, updated: 0 });
	expect(await readBaseline()).toEqual(publicBaseline);
});

it("collectPage 返回完整 payload，changesSince 可直接消费不再采集", async () => {
	const body = el("body", {}, [el("button", {}, ["Save"])]);
	const page = loadSnapshotPage({ body });
	const collectCalls: unknown[] = [];
	PAGE_GLOBAL.__piChromeSnapshotPage = {
		...page.page,
		collect: (options?: { light?: boolean }) => {
			collectCalls.push(options);
			return page.page.collect(options);
		},
	};
	stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();
	const baseline = await module.markBaseline(406);
	append(body, el("button", {}, ["Extra"]));

	collectCalls.length = 0;
	const payload = await module.collectPage(406);
	expect(collectCalls).toEqual([{}]);
	expect(payload).not.toHaveProperty("fields");
	const elements = payload.elements as Array<{ rect?: unknown }>;
	expect(elements[0]?.rect).toBeDefined();

	collectCalls.length = 0;
	const changes = await module.changesSince(406, baseline, payload);
	expect(collectCalls).toEqual([]);
	expect(changes).toMatchObject({ added: 1, removed: 0, updated: 0 });
});

it("snapshotFromPayload 复用已有 payload，不执行脚本", async () => {
	const body = el("body", {}, [el("button", {}, ["Save"])]);
	const page = loadSnapshotPage({ body });
	const collectCalls: unknown[] = [];
	PAGE_GLOBAL.__piChromeSnapshotPage = {
		...page.page,
		collect: (options?: { light?: boolean }) => {
			collectCalls.push(options);
			return page.page.collect(options);
		},
	};
	const stub = stubChrome({ executeScript: runInPage });
	const module = await loadSnapshot();
	const payload = await module.collectPage(407);

	collectCalls.length = 0;
	const result = await module.snapshotFromPayload(407, payload, {
		mode: "refs",
		maxElements: 80,
		textChars: 18_000,
	});
	expect(collectCalls).toEqual([]);
	expect(result.mode).toBe("refs");
	expect(result.elements).toEqual([expect.objectContaining({ name: "Save" })]);
	expect(result).not.toHaveProperty("fields");

	const readStored = stub.storage.session.get as unknown as (
		key: string,
	) => Promise<Record<string, unknown>>;
	const stored = await readStored("snapshot.baseline.407");
	expect(stored["snapshot.baseline.407"]).toBeDefined();
});

it("跨域 iframe 计入 blockedFrames 并给出提示", async () => {
	mountPage(
		el("body", {}, [
			el("button", {}, ["Save"]),
			el("iframe", { contentDocument: null }),
		]),
	);
	stubChrome({ executeScript: runInPage });
	const result = await loadSnapshot().then((module) =>
		module.snapshotPage({ tabId: 408, maxElements: 80, textChars: 18_000 }),
	);

	expect(result.hints).toEqual([expect.stringMatching(/1.*cross-origin/)]);
});

const tableRow = (id: string, customer: string) =>
	el("tr", {}, [
		el("td", {}, [id]),
		el("td", {}, [customer]),
		el("td", {}, [
			el("a", { attrs: { href: "/edit" } }, ["编辑"]),
			el("button", {}, ["删除"]),
		]),
	]);

async function readPage(
	body: ReturnType<typeof el>,
	params: { query?: string; rows?: boolean; overview?: number },
) {
	mountPage(body);
	stubChrome({ executeScript: runInPage });
	const { snapshotPage } = await loadSnapshot();
	return (await snapshotPage({
		tabId: 1,
		maxElements: 80,
		textChars: 4000,
		...params,
	})) as {
		elements: { name: string; row?: string }[];
		hints?: string[];
		summary?: string;
	};
}

it("rows 按行内任意列命中控件，不带 rows 时不命中", async () => {
	const body = el("body", {}, [
		el("table", {}, [tableRow("PX-1", "张三"), tableRow("PX-2", "李四")]),
	]);
	const found = await readPage(body, { query: "李四", rows: true });
	expect(found.elements.map(({ name, row }) => [name, row])).toEqual([
		["编辑", "PX-2 李四 编辑 删除"],
		["删除", "PX-2 李四 编辑 删除"],
	]);
	const plain = await readPage(body, { query: "李四" });
	expect(plain.elements).toEqual([]);
});

it("rows 命中过多行时只留名称命中的控件", async () => {
	const body = el("body", {}, [
		el(
			"table",
			{},
			Array.from({ length: 11 }, (_, i) => tableRow(`PX-${i}`, "张三")),
		),
	]);
	const byRow = await readPage(body, { query: "张三", rows: true });
	expect(byRow.elements).toEqual([]);
	const byName = await readPage(body, { query: "编辑", rows: true });
	expect(byName.elements.map((e) => [e.name, e.row])).toEqual(
		Array(3).fill(["编辑", undefined]),
	);
	expect(byName.hints?.[0]).toContain('+8 more link "编辑" in rows');
});

it("模态框打开时不列背景控件，正文节选取自模态框", async () => {
	const main = el("main", {}, [el("button", {}, ["保存"]), "背景正文"]);
	const dialog = el("dialog", {}, [
		el("p", {}, ["确认删除？"]),
		el("button", {}, ["保存"]),
	]);
	dialog.matches = (selector: string) => selector === ":modal";
	const found = await readPage(el("body", {}, [main, dialog]), {
		overview: 300,
	});
	expect(found.elements.map((e) => e.name)).toEqual(["保存"]);
	expect(found.hints).toContain("1 controls behind the open dialog not listed");
	expect(found.summary).toContain("确认删除？");
	expect(found.summary).not.toContain("背景正文");
});

it("aria-modal 之外只排除有隐藏标记的控件，视口外的不猜", async () => {
	const body = el("body", {}, [
		el("main", { attrs: { "aria-hidden": "true" } }, [
			el("button", {}, ["背景"]),
		]),
		el("div", { attrs: { role: "dialog", "aria-modal": "true" } }, [
			el("button", {}, ["确定"]),
		]),
		el("button", { rect: { x: 0, y: 5000, width: 10, height: 10 } }, ["页脚"]),
	]);
	const found = await readPage(body, { overview: 300 });
	const names = found.elements.map((e) => e.name);
	expect(names).toContain("确定");
	expect(names).toContain("页脚");
	expect(names).not.toContain("背景");
});

it("折叠各行的同名控件后再截断，表格后面的控件和选中项都还在", async () => {
	const rows = Array.from({ length: 100 }, (_, i) =>
		el("tr", {}, [
			el("td", {}, [`SO-${i}`]),
			el("td", {}, [
				el("input", {
					checked: i === 50,
					attrs: { type: "checkbox", "aria-label": "选择" },
				}),
				el("button", {}, ["登记"]),
			]),
		]),
	);
	const body = el("body", {}, [
		el("table", {}, rows),
		el("button", {}, ["下一页"]),
	]);
	const found = await readPage(body, { overview: 300, rows: true });
	const names = found.elements.map((e) => e.name);
	expect(names.filter((n) => n === "登记")).toHaveLength(3);
	expect(names.filter((n) => n === "选择")).toHaveLength(4);
	expect(names).toContain("下一页");
	expect(found.hints).toHaveLength(2);
	// 按名称定位不带读取标志，必须看到全部同名项才能判歧义。
	const locate = await readPage(body, { query: "登记" });
	expect(locate.elements.length).toBeGreaterThan(3);
});

it("替换后在页内核对字段值，只回布尔，密码不核对", async () => {
	const input = el("input", { value: "", attrs: { type: "text" } });
	const secret = el("input", { value: "", attrs: { type: "password" } });
	const { page } = loadSnapshotPage({ body: el("body", {}, [input, secret]) });
	const collect = page.collect as (options: object) => {
		elements: { ref: string }[];
		fieldMatches?: boolean;
	};
	const refs = collect({}).elements.map((e) => e.ref);
	input.value = "Lin Q";
	secret.value = "hunter2";
	const options = { fieldRef: refs[0], fieldText: "Lin Q" };
	const reply = collect(options);
	expect(reply.fieldMatches).toBe(true);
	expect(JSON.stringify(reply)).not.toContain("Lin Q");
	const again = collect({}).elements.map((e) => e.ref);
	expect(again[0]).toBe(refs[0]);
	input.value = "LIN Q";
	expect(collect({ fieldRef: again[0], fieldText: "Lin Q" }).fieldMatches).toBe(
		false,
	);
	expect(
		collect({ fieldRef: refs[1], fieldText: "hunter2" }).fieldMatches,
	).toBeUndefined();
	expect(collect({}).elements[0]?.ref).not.toBe(refs[0]);
});
