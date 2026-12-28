import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type {
	ExtensionAPI,
	ExtensionContext,
	Theme,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { initTheme } from "@earendil-works/pi-coding-agent";
import {
	type Component,
	CURSOR_MARKER,
	Markdown,
	stripTerminalSequences,
	type TUI,
} from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import piAsk, { MARKDOWN_CACHE_LIMIT } from "../src/index.ts";

const dirs: string[] = [];

function useConfig(config?: unknown): string {
	const dir = mkdtempSync(join(tmpdir(), "pi-ask-index-"));
	dirs.push(dir);
	if (config !== undefined) {
		mkdirSync(join(dir, "pi-ask-question-lite"), { recursive: true });
		writeFileSync(
			join(dir, "pi-ask-question-lite", "config.json"),
			JSON.stringify(config),
			"utf-8",
		);
	}
	vi.stubEnv("PI_CODING_AGENT_DIR", dir);
	return dir;
}

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

type Event = { channel: string; data: unknown };
type Result = {
	content: { type: string; text: string }[];
	details: {
		answers: {
			index: number;
			question: string;
			selected: number[];
			custom?: string;
			note?: string;
			notes?: Record<string, string>;
		}[];
		skipped?: number[];
		aborted: boolean;
	};
	terminate?: boolean;
};
type Execute = (
	toolCallId: string,
	params: unknown,
	signal: unknown,
	onUpdate: unknown,
	ctx: ExtensionContext,
) => Promise<Result>;

/** 注册出来的第一个工具：没有就当场失败，别让 undefined 顺着断言流下去。 */
function firstTool(tools: ToolDefinition[]): ToolDefinition {
	const tool = tools[0];
	if (tool === undefined) throw new Error("piAsk 没有注册工具");
	return tool;
}

/** 结果的第一段文本：没有内容就当场失败，断言不能跑在 undefined 上。 */
function contentText(result: Result): string {
	const content = result.content[0];
	if (content === undefined) throw new Error("结果没有 content[0]");
	return content.text;
}

function setup(): {
	tools: ToolDefinition[];
	events: Event[];
	execute: Execute;
	start: (mode: string) => void;
} {
	const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
	const tools: ToolDefinition[] = [];
	const events: Event[] = [];
	const api = {
		registerTool: (definition: ToolDefinition) => tools.push(definition),
		on: (name: string, handler: (event: unknown, ctx: unknown) => void) =>
			handlers.set(name, handler),
		events: {
			emit: (channel: string, data: unknown) => events.push({ channel, data }),
			on: () => () => undefined,
		},
	} as unknown as ExtensionAPI;
	piAsk(api);
	const tool = firstTool(tools);
	return {
		tools,
		events,
		execute: tool.execute as unknown as Execute,
		start: (mode) => handlers.get("session_start")?.({}, { mode }),
	};
}

const FAKE_THEME = {
	fg: (_token: string, text: string) => text,
	style: (text: string, _options: unknown) => text,
	bold: (text: string) => text,
} as unknown as Theme;

type Controls = {
	component?: Component;
	settled: boolean;
	/** 组件调 done() 的次数：出口只能有一个。 */
	doneCalls: number;
	abort: ReturnType<typeof vi.fn>;
};

function makeCtx(
	mode: string,
	controls: Controls,
	rows = 40,
): ExtensionContext {
	const tui = {
		terminal: { rows, columns: 120 },
		requestRender: () => undefined,
	} as unknown as TUI;
	return {
		mode,
		hasUI: true,
		abort: controls.abort,
		ui: {
			custom: (
				factory: (
					tui: TUI,
					theme: Theme,
					keybindings: unknown,
					done: (result: unknown) => void,
				) => Component,
			) =>
				new Promise((resolve, reject) => {
					try {
						controls.component = factory(tui, FAKE_THEME, {}, (result) => {
							controls.settled = true;
							controls.doneCalls += 1;
							resolve(result);
						});
					} catch (error) {
						reject(error);
					}
				}),
		},
	} as unknown as ExtensionContext;
}

function controls(): Controls {
	return { settled: false, doneCalls: 0, abort: vi.fn() };
}

const params = {
	questions: [
		{
			question: "Which one?",
			options: [{ label: "Alpha" }, { label: "Beta" }],
		},
	],
};

const pairParams = {
	questions: [
		...params.questions,
		{
			question: "And the second?",
			options: [{ label: "Gamma" }, { label: "Delta" }],
		},
	],
};

describe("注册", () => {
	it("PI_CODING_AGENT_DIR 含波浪号时加载该目录的配置", () => {
		const dir = useConfig({ tools: { ask: { name: "question" } } });
		const home = dirname(dir);
		vi.stubEnv("HOME", home);
		vi.stubEnv("USERPROFILE", home);
		vi.stubEnv("PI_CODING_AGENT_DIR", `~/${basename(dir)}`);

		expect(firstTool(setup().tools).name).toBe("question");
	});

	it("注册 ask 工具，model-only，guidance 占位换成工具名", () => {
		useConfig();
		const { tools } = setup();
		expect(tools).toHaveLength(1);
		const tool = firstTool(tools);
		expect(tool.name).toBe("ask");
		expect(tool.exposure).toBe("model-only");
		expect(tool).toMatchObject({ executionMode: "sequential" });
		expect(tool.description).not.toContain("tool-name");
		for (const guideline of tool.promptGuidelines ?? []) {
			expect(guideline).toMatch(/^ask: /);
			expect(guideline).not.toContain("tool-name");
		}
	});

	it("声明严格采样，且当前 schema 真能进严格子集", () => {
		useConfig();
		const tool = firstTool(setup().tools);
		expect(tool.constrainedSampling).toEqual({
			type: "json_schema",
			strict: "prefer",
		});
		// 严格子集不收这些关键字，混进来整条工具就静默退回非严格（见 docs/ARCHITECTURE.md）。
		expect(JSON.stringify(tool.parameters)).not.toMatch(
			/"(anyOf|oneOf|allOf|not|if|then|else|\$ref|patternProperties|dependencies|unevaluatedProperties|propertyNames|contains|prefixItems|maxItems|uniqueItems)":/,
		);
	});

	it("schema 不接受空问题或空选项", () => {
		useConfig();
		const tool = firstTool(setup().tools);
		expect(tool.parameters).toMatchObject({
			properties: {
				questions: {
					minItems: 1,
					items: { properties: { options: { minItems: 1 } } },
				},
			},
		});
	});

	it("默认不注册 promptSnippet", () => {
		useConfig();
		const { tools } = setup();
		expect(firstTool(tools).promptSnippet).toBeUndefined();
	});

	it("guidance.promptSnippet 非空时注册那一行", () => {
		useConfig({ guidance: { promptSnippet: "tool-name: Ask once." } });
		const { tools } = setup();
		expect(firstTool(tools).promptSnippet).toBe("ask: Ask once.");
	});

	it("改名后注册名与 guidelines 前缀一起换", () => {
		useConfig({ tools: { ask: { name: "question" } } });
		const { tools } = setup();
		expect(firstTool(tools).name).toBe("question");
		for (const guideline of firstTool(tools).promptGuidelines ?? [])
			expect(guideline).toMatch(/^question: /);
	});
});

describe("无 UI", () => {
	it("mode 不是 tui 时抛错，不发事件，不挂组件", async () => {
		useConfig();
		const { execute, events } = setup();
		const state = controls();
		await expect(
			execute("call", params, undefined, undefined, makeCtx("rpc", state)),
		).rejects.toThrow(/needs the interactive TUI/);
		expect(events).toEqual([]);
		expect(state.component).toBeUndefined();
	});
});

describe("提交", () => {
	it("数字键选中后返回结果，herdr 事件成对，不中止本轮", async () => {
		useConfig();
		const { execute, events } = setup();
		const state = controls();
		const pending = execute(
			"call",
			params,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		state.component?.handleInput?.("2");
		const result = await pending;

		expect(result.terminate).toBeUndefined();
		expect(result.details).toEqual({
			answers: [{ index: 0, question: "Which one?", selected: [1] }],
			aborted: false,
		});
		expect(contentText(result)).toContain("Which one? => Beta");
		expect(events).toEqual([
			{ channel: "herdr:blocked", data: { active: true, label: "ask" } },
			{ channel: "herdr:blocked", data: { active: false, label: "ask" } },
		]);
		expect(state.abort).not.toHaveBeenCalled();
	});

	it("note 编辑走 Input：e、输入、回车", async () => {
		useConfig();
		const { execute } = setup();
		const state = controls();
		const pending = execute(
			"call",
			params,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		state.component?.handleInput?.("e");
		state.component?.handleInput?.("选 Beta");
		state.component?.handleInput?.("\r");
		const result = await pending;
		expect(result.details.answers[0]).toMatchObject({
			selected: [0],
			note: "选 Beta",
		});
	});

	it("keys.annotate 换成 n 后，n 打开补充说明", async () => {
		useConfig({ keys: { annotate: "n" } });
		const { execute } = setup();
		const state = controls();
		const pending = execute(
			"call",
			params,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		state.component?.handleInput?.("n");
		state.component?.handleInput?.("why");
		state.component?.handleInput?.("\r");
		const result = await pending;
		expect(result.details.answers[0]).toMatchObject({ note: "why" });
	});

	it("Custom 行优先响应可打印的提前提交键", async () => {
		useConfig({ keys: { submitEarly: "s" }, ui: { bell: false } });
		const { execute } = setup();
		const state = controls();
		const pending = execute(
			"call",
			pairParams,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		state.component?.handleInput?.("1");
		state.component?.handleInput?.("\x1b[B");
		state.component?.handleInput?.("\x1b[B");
		state.component?.handleInput?.("s");

		expect(state.settled).toBe(true);
		expect((await pending).details).toEqual({
			answers: [{ index: 0, question: "Which one?", selected: [0] }],
			skipped: [1],
			aborted: false,
		});
	});

	it("Custom 行直接敲字进编辑，编辑中提交键仍是文字", async () => {
		useConfig({ keys: { submitEarly: "s" }, ui: { bell: false } });
		const { execute } = setup();
		const state = controls();
		const pending = execute(
			"call",
			params,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		state.component?.handleInput?.("\x1b[B");
		state.component?.handleInput?.("\x1b[B");
		state.component?.handleInput?.("h");
		state.component?.handleInput?.("s");
		state.component?.handleInput?.("\r");
		expect(state.settled).toBe(true);
		const result = await pending;
		expect(result.details.answers[0]).toMatchObject({ custom: "hs" });
	});

	it("Custom 行以数字开头时进入编辑，不误选预置选项", async () => {
		useConfig({ ui: { bell: false } });
		const { execute } = setup();
		const state = controls();
		const pending = execute(
			"call",
			params,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		state.component?.handleInput?.("\x1b[B");
		state.component?.handleInput?.("\x1b[B");
		state.component?.handleInput?.("1");
		state.component?.handleInput?.("2");
		state.component?.handleInput?.("\r");
		expect(state.settled).toBe(true);
		const result = await pending;
		expect(result.details.answers[0]).toMatchObject({ custom: "12" });
	});
});

it("小终端向上编辑 Custom 时，光标所在行仍可见", async () => {
	useConfig({ ui: { bell: false } });
	const { execute } = setup();
	const state = controls();
	const pending = execute(
		"call",
		{
			questions: [
				{ ...params.questions[0], question: "Pick\nMore context\nLast detail" },
			],
		},
		undefined,
		undefined,
		makeCtx("tui", state, 24),
	);
	const component = state.component;
	if (component?.handleInput === undefined) throw new Error("没有问答组件");
	const text = Array.from(
		{ length: 10 },
		(_, index) => `Text line ${index + 1}`,
	);
	component.handleInput("\x1b[B");
	component.handleInput("\x1b[B");
	component.handleInput("\r");
	component.handleInput(`\x1b[200~${text.join("\n")}\x1b[201~`);
	component.render(80);
	for (let line = 1; line < text.length; line++)
		component.handleInput("\x1b[A");

	const frame = component.render(80);
	component.handleInput("\r");
	await pending;

	const cursor = frame.find((line) => line.includes(CURSOR_MARKER)) ?? "";
	expect(stripTerminalSequences(cursor).trimEnd()).toBe("▎ Text line 1");
	expect(frame.length).toBeLessThanOrEqual(10);
});

it("小终端能读到长题干末尾，再回到原选项", async () => {
	useConfig({ ui: { bell: false } });
	const { execute } = setup();
	const state = controls();
	const question = [
		...Array.from({ length: 11 }, (_, index) => `Question detail ${index + 1}`),
		"Final question line",
	].join("\n");
	const pending = execute(
		"call",
		{ questions: [{ ...params.questions[0], question }] },
		undefined,
		undefined,
		makeCtx("tui", state, 20),
	);
	const component = state.component;
	if (component?.handleInput === undefined) throw new Error("没有问答组件");
	const list = component.render(80);
	component.handleInput("\x1b[A");
	const read: string[] = [];
	for (let step = 0; step < 12; step++) {
		const frame = component.render(80);
		expect(frame.length).toBeLessThanOrEqual(9);
		read.push(...frame);
		component.handleInput("\x1b[B");
	}

	expect(read).toEqual(expect.arrayContaining(question.split("\n")));
	expect(list.at(-1)).toContain("↑ read question");
	component.handleInput("\r");
	expect(state.settled).toBe(false);
	expect(component.render(80)).toEqual(list);
	component.handleInput("\r");
	expect(state.settled).toBe(true);
	expect((await pending).details.answers[0]?.selected).toEqual([0]);
});

describe("输入法文本", () => {
	/** 光标走到 Custom 行，接下来的输入落在自由输入框里。 */
	async function typeOnCustom(keys: string[]): Promise<Result> {
		useConfig();
		const { execute } = setup();
		const state = controls();
		const pending = execute(
			"call",
			params,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		const input = (data: string) => state.component?.handleInput?.(data);
		input("\x1b[B");
		input("\x1b[B");
		for (const key of keys) input(key);
		return pending;
	}

	it("输入法一次提交多个汉字时整段进编辑，不逐个丢字", async () => {
		const result = await typeOnCustom(["你好", "\r"]);
		expect(result.details.answers[0]).toMatchObject({ custom: "你好" });
	});

	it("非 BMP emoji 能进编辑态并原样落地", async () => {
		const result = await typeOnCustom(["😀", "\r"]);
		expect(result.details.answers[0]).toMatchObject({ custom: "😀" });
	});

	it("组合 emoji 的序列也整段放行", async () => {
		const result = await typeOnCustom(["👨‍👩‍👧‍👦", "\r"]);
		expect(result.details.answers[0]).toMatchObject({
			custom: "👨‍👩‍👧‍👦",
		});
	});

	it("控制字符与空串仍拒绝：不进编辑，Esc 直接中止整次问答", async () => {
		for (const data of ["\x01", "\x7f", "\u0085", ""]) {
			useConfig();
			const { execute } = setup();
			const state = controls();
			const pending = execute(
				"call",
				params,
				undefined,
				undefined,
				makeCtx("tui", state),
			);
			const input = (key: string) => state.component?.handleInput?.(key);
			input("\x1b[B");
			input("\x1b[B");
			input(data);
			// 还在列表态才会整次中止；真进了编辑态这里只会退回列表并挂住。
			input("\x1b");
			const result = await pending;
			expect(result.details.aborted, JSON.stringify(data)).toBe(true);
		}
	});
});

describe("折叠", () => {
	it("ctrl+] 折叠成一行，再按恢复，答案与焦点都在", async () => {
		useConfig();
		const { execute } = setup();
		const state = controls();
		const pending = execute(
			"call",
			pairParams,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		const expand = state.component?.render(80) ?? [];
		const toggle = () => state.component?.handleInput?.("\x1d");
		toggle();
		const collapsed = state.component?.render(80) ?? [];
		expect(collapsed).toHaveLength(1);
		expect(collapsed[0]).toContain("Ask collapsed (0/2)");
		expect(collapsed[0]).toContain("ctrl+] expand");
		toggle();
		expect(state.component?.render(80)).toEqual(expand);

		state.component?.handleInput?.("1");
		state.component?.handleInput?.("\x1b");
		await pending;
	});

	it("collapse 配成 off 时 ctrl+] 不折叠", async () => {
		useConfig({ keys: { collapse: "off" } });
		const { execute } = setup();
		const state = controls();
		void execute("call", params, undefined, undefined, makeCtx("tui", state));
		const before = state.component?.render(80) ?? [];
		state.component?.handleInput?.("\x1d");
		expect(state.component?.render(80)).toEqual(before);
	});
});

describe("多选", () => {
	it("Enter 只勾选，走到 Confirm 行按 Enter 才收题", async () => {
		useConfig();
		const { execute } = setup();
		const state = controls();
		const multi = {
			questions: [
				{
					question: "Pick many",
					multiSelect: true,
					options: [{ label: "A" }, { label: "B" }],
				},
			],
		};
		const pending = execute(
			"call",
			multi,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		const input = (data: string) => state.component?.handleInput?.(data);
		input("\r");
		input(" ");
		input("\x1b[B");
		input("\r");
		input("\x1b[B");
		input("\x1b[B");
		expect(state.settled).toBe(false);
		input("\r");
		const result = await pending;
		expect(result.details.answers[0]).toMatchObject({ selected: [0, 1] });
	});

	it("e 给单个选项写 note：Enter 保存并自动勾选，焦点留在列表", async () => {
		useConfig();
		const { execute } = setup();
		const state = controls();
		const multi = {
			questions: [
				{
					question: "Pick many",
					multiSelect: true,
					options: [{ label: "A" }, { label: "B" }],
				},
			],
		};
		const pending = execute(
			"call",
			multi,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		const input = (data: string) => state.component?.handleInput?.(data);
		input("e");
		input("A 的理由");
		input("\r");
		expect(state.settled).toBe(false);
		input("\x1b[B");
		input("e");
		input("B 的理由");
		input("\r");
		input("\x1b[B");
		input("\x1b[B");
		input("\r");
		const result = await pending;
		expect(result.details.answers[0]).toMatchObject({
			selected: [0, 1],
			notes: { "0": "A 的理由", "1": "B 的理由" },
		});
	});

	it("Space 不再切换勾选", async () => {
		useConfig();
		const { execute } = setup();
		const state = controls();
		const multi = {
			questions: [
				{
					question: "Pick many",
					multiSelect: true,
					options: [{ label: "A" }, { label: "B" }],
				},
			],
		};
		void execute("call", multi, undefined, undefined, makeCtx("tui", state));
		state.component?.handleInput?.(" ");
		const lines = state.component?.render(80) ?? [];
		expect(lines.join("\n")).not.toContain("■");
	});
});

describe("中止", () => {
	it("Esc 返回 terminate、清空答案，并调 ctx.abort", async () => {
		useConfig();
		const { execute, events } = setup();
		const state = controls();
		const pending = execute(
			"call",
			pairParams,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		state.component?.handleInput?.("1");
		state.component?.handleInput?.("\x1b");
		const result = await pending;

		expect(result.terminate).toBe(true);
		expect(result.details).toEqual({ answers: [], aborted: true });
		expect(contentText(result)).toMatch(/aborted/i);
		expect(state.abort).toHaveBeenCalledTimes(1);
		expect(
			events.map((event) => (event.data as { active: boolean }).active),
		).toEqual([true, false]);
	});

	it("编辑态 Esc 只退编辑，对话框还开着", async () => {
		useConfig();
		const { execute } = setup();
		const state = controls();
		const pending = execute(
			"call",
			params,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		state.component?.handleInput?.("e");
		state.component?.handleInput?.("a");
		state.component?.handleInput?.("\x1b");
		expect(state.settled).toBe(false);
		state.component?.handleInput?.("\x1b");
		const result = await pending;
		expect(result.details.aborted).toBe(true);
	});

	it("signal 中止时关闭组件，done 只一次，herdr 事件成对", async () => {
		useConfig();
		const { execute, events } = setup();
		const state = controls();
		const controller = new AbortController();
		const pending = execute(
			"call",
			pairParams,
			controller.signal,
			undefined,
			makeCtx("tui", state),
		);
		controller.abort();
		// 中止之后按键不该再走到第二个出口。
		state.component?.handleInput?.("1");
		state.component?.handleInput?.("\r");
		const result = await pending;

		expect(result.terminate).toBe(true);
		expect(result.details).toEqual({ answers: [], aborted: true });
		expect(state.doneCalls).toBe(1);
		expect(
			events.map((event) => (event.data as { active: boolean }).active),
		).toEqual([true, false]);
	});

	it("signal 在挂载前就已中止时也直接退出，不挂住对话框", async () => {
		useConfig();
		const { execute, events } = setup();
		const state = controls();
		const controller = new AbortController();
		controller.abort();
		const result = await execute(
			"call",
			params,
			controller.signal,
			undefined,
			makeCtx("tui", state),
		);

		expect(result.details).toEqual({ answers: [], aborted: true });
		expect(state.doneCalls).toBe(1);
		expect(
			events.map((event) => (event.data as { active: boolean }).active),
		).toEqual([true, false]);
	});

	it("只在没有 TUI 的会话里撤下工具", () => {
		useConfig();
		const { tools, start } = setup();
		start("tui");
		expect(tools.map((tool) => tool.exposure)).toEqual(["model-only"]);
		start("print");
		expect(tools.at(-1)).toMatchObject({ name: "ask", exposure: "hidden" });
	});

	it("组件抛错时 herdr 事件也要成对发出", async () => {
		useConfig();
		const { execute, events } = setup();
		const ctx = {
			mode: "tui",
			hasUI: true,
			abort: vi.fn(),
			ui: { custom: () => Promise.reject(new Error("boom")) },
		} as unknown as ExtensionContext;
		await expect(
			execute("call", params, undefined, undefined, ctx),
		).rejects.toThrow("boom");
		expect(
			events.map((event) => (event.data as { active: boolean }).active),
		).toEqual([true, false]);
	});
});

type ToolRenderers = {
	renderCall?: (args: unknown, theme: Theme, context: unknown) => Component;
	renderResult?: (
		result: unknown,
		options: unknown,
		theme: Theme,
		context: unknown,
	) => Component;
};

describe("聊天记录", () => {
	const theme = {
		fg: (token: string, text: string) =>
			token === "muted" ? `\x1b[2m${text}\x1b[22m` : text,
		bold: (text: string) => text,
		style: (text: string) => text,
	} as unknown as Theme;
	const lines = (component: Component) =>
		component.render(80).map((line) => stripTerminalSequences(line).trimEnd());

	function renderers(): ToolRenderers {
		useConfig();
		return setup().tools[0] as unknown as ToolRenderers;
	}

	it("调用行只显示 Ask 与题目标签", () => {
		const { renderCall } = renderers();
		const component = renderCall?.(
			{
				questions: [
					{ tabLabel: "风格", question: "Which one?", options: [] },
					{ question: "细节？\n第二行", options: [] },
				],
			},
			theme,
			{},
		);
		expect(lines(component as Component)).toEqual(["Ask 风格 · 细节？"]);
	});

	it("结果每题一行，跳过项 dim", () => {
		const { renderResult } = renderers();
		const component = renderResult?.(
			{
				content: [],
				details: {
					aborted: false,
					answers: [{ index: 0, question: "Q", selected: [1] }],
					skipped: [1],
				},
			},
			{},
			theme,
			{
				args: {
					questions: [
						{
							tabLabel: "风格",
							question: "Which one?",
							options: [{ label: "A" }, { label: "B" }],
						},
						{ tabLabel: "细节", question: "Second", options: [{ label: "C" }] },
					],
				},
			},
		);
		const rendered = (component as Component).render(80);
		expect(
			rendered.map((line) => stripTerminalSequences(line).trimEnd()),
		).toEqual(["✓ 风格: B", "细节: skipped"]);
		expect(rendered[1]).toContain("\x1b[2m");
	});

	it("展开态按题列出完整题干与选项 note", () => {
		const { renderResult } = renderers();
		const component = renderResult?.(
			{
				content: [],
				details: {
					aborted: false,
					answers: [
						{
							index: 0,
							question: "First\nsecond",
							selected: [0, 1],
							notes: { "0": "理由 A" },
						},
					],
					skipped: [1],
				},
			},
			{ expanded: true },
			theme,
			{
				args: {
					questions: [
						{
							tabLabel: "One",
							question: "First\nsecond",
							options: [{ label: "A" }, { label: "B" }],
						},
						{
							tabLabel: "Two",
							question: "Second question",
							options: [{ label: "C" }],
						},
					],
				},
			},
		);
		expect(lines(component as Component)).toEqual([
			"✓ One",
			"  First",
			"  second",
			"  - A (note: 理由 A)",
			"  - B",
			"Two: skipped",
			"  Second question",
		]);
	});

	it("旧记录没有 questions 也不抛，退化成最小渲染", () => {
		const { renderResult } = renderers();
		const result = {
			content: [],
			details: {
				aborted: false,
				answers: [{ index: 0, question: "Q", selected: [0] }],
			},
		};
		for (const args of [{}, undefined, { questions: null }]) {
			const component = renderResult?.(result, {}, theme, { args });
			expect(lines(component as Component)).toEqual(["✓ Q1: #1"]);
		}
	});

	it("旧记录没有 questions 时展开态也不抛", () => {
		const { renderResult } = renderers();
		const component = renderResult?.(
			{ content: [], details: { aborted: true, answers: [] } },
			{ expanded: true },
			theme,
			{ args: {} },
		);
		expect(lines(component as Component)).toEqual(["✗ aborted"]);
	});

	it("中止只显示 dim 的 ✗ aborted", () => {
		const { renderResult } = renderers();
		const component = renderResult?.(
			{ content: [], details: { aborted: true, answers: [] } },
			{},
			theme,
			{ args: { questions: [] } },
		);
		const rendered = (component as Component).render(80);
		expect(
			rendered.map((line) => stripTerminalSequences(line).trimEnd()),
		).toEqual(["✗ aborted"]);
		expect(rendered[0]).toContain("\x1b[2m");
	});
});

describe("渲染与铃", () => {
	it("带 preview 的题能渲染出并排列", async () => {
		initTheme();
		useConfig();
		const { execute } = setup();
		const state = controls();
		const previewParams = {
			questions: [
				{
					question: "Pick",
					options: [{ label: "A", preview: "# Title" }, { label: "B" }],
				},
			],
		};
		void execute(
			"call",
			previewParams,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		const lines = state.component?.render(120) ?? [];
		expect(
			lines.some((line) => line.includes("│") && line.includes("Title")),
		).toBe(true);
	});

	it("ui.bell 为真时挂载响一次，提交与中止都不再响", async () => {
		useConfig();
		const write = vi
			.spyOn(process.stdout, "write")
			.mockImplementation(() => true);
		const bells = () =>
			write.mock.calls.filter((call) => String(call[0]).includes("\x07"))
				.length;

		const first = setup();
		const firstState = controls();
		const pending = first.execute(
			"call",
			params,
			undefined,
			undefined,
			makeCtx("tui", firstState),
		);
		expect(bells()).toBe(1);
		firstState.component?.handleInput?.("1");
		await pending;
		expect(bells()).toBe(1);

		write.mockClear();
		const second = setup();
		const secondState = controls();
		const aborted = second.execute(
			"call",
			params,
			undefined,
			undefined,
			makeCtx("tui", secondState),
		);
		expect(bells()).toBe(1);
		secondState.component?.handleInput?.("\x1b");
		await aborted;
		expect(bells()).toBe(1);

		write.mockClear();
		useConfig({ ui: { bell: false } });
		const quiet = setup();
		const quietState = controls();
		const silent = quiet.execute(
			"call",
			params,
			undefined,
			undefined,
			makeCtx("tui", quietState),
		);
		expect(bells()).toBe(0);
		quietState.component?.handleInput?.("1");
		await silent;
		expect(bells()).toBe(0);
	});
});

describe("预览渲染缓存", () => {
	/** 右栏比左栏窄不了，只有够长的 preview 才能让列宽随终端宽一起变。 */
	const LONG = "x".repeat(400);
	/** 与 LONG 一样宽，好让两个 (text, width) 键只差文本。 */
	const OTHER = "y".repeat(400);
	const previewParams = {
		questions: [
			{
				question: "Pick",
				options: [
					{ label: "A", preview: LONG },
					{ label: "B", preview: OTHER },
				],
			},
		],
	};
	const FIRST_WIDTH = 100;

	/**
	 * 缓存命中就不会再造 Markdown，于是 render 的次数等于构造次数。
	 * 返回值是每次渲染用到的列宽，按调用时序排。
	 */
	function countRenders(): () => number[] {
		const spy = vi.spyOn(Markdown.prototype, "render");
		return () => spy.mock.calls.map(([width]) => width);
	}

	async function openPreview(): Promise<{
		state: Controls;
		pending: Promise<Result>;
		calls: () => number[];
	}> {
		initTheme();
		useConfig();
		const { execute } = setup();
		const state = controls();
		const calls = countRenders();
		const pending = execute(
			"call",
			previewParams,
			undefined,
			undefined,
			makeCtx("tui", state),
		);
		return { state, pending, calls };
	}

	const keep = async (pending: Promise<Result>, state: Controls) => {
		state.component?.handleInput?.("\x1b");
		await pending;
	};

	it("同一 preview 与宽度只渲染一次，重绘复用同一份结果", async () => {
		const { state, pending, calls } = await openPreview();
		const first = state.component?.render(120) ?? [];
		const second = state.component?.render(120) ?? [];
		expect(second).toEqual(first);
		expect(calls()).toHaveLength(1);
		await keep(pending, state);
	});

	it("宽度变了必须重建：并排与堆叠两套列宽各渲染一次", async () => {
		const { state, pending, calls } = await openPreview();
		const wide = state.component?.render(120) ?? [];
		const narrow = state.component?.render(80) ?? [];
		expect(calls()).toHaveLength(2);
		expect(new Set(calls()).size).toBe(2);
		expect(wide).not.toEqual(narrow);
		expect(narrow.some((line) => line.includes("xxxx"))).toBe(true);
		await keep(pending, state);
	});

	it("换选项换文本时不串味：新 preview 重建，旧 preview 不再出现", async () => {
		const { state, pending, calls } = await openPreview();
		state.component?.render(120);
		state.component?.handleInput?.("\x1b[B");
		const lines = (state.component?.render(120) ?? []).join("\n");
		expect(calls()).toHaveLength(2);
		expect(lines).toContain("yyyy");
		expect(lines).not.toContain("xxxx");
		await keep(pending, state);
	});

	it("超过上限按最久未用淘汰：整屏轮换后旧的键要重建，刚用过的还在", async () => {
		const { state, pending, calls } = await openPreview();
		const widths = Array.from(
			{ length: MARKDOWN_CACHE_LIMIT },
			(_unused, index) => FIRST_WIDTH + index,
		);
		for (const width of widths) state.component?.render(width);

		const rendersOf = (width: number) =>
			calls().filter((each) => each === width);
		const markdownWidths = calls();
		// 每个终端宽都换出一个新的 (text, width) 键，全都进过缓存。
		expect(markdownWidths).toHaveLength(MARKDOWN_CACHE_LIMIT);
		expect(new Set(markdownWidths).size).toBe(MARKDOWN_CACHE_LIMIT);

		// 再碰一次最早那个键，把它挪到最近使用的一端。
		const [oldest, secondOldest] = markdownWidths;
		if (oldest === undefined || secondOldest === undefined)
			throw new Error("期望至少两个不同的渲染宽度");
		state.component?.render(FIRST_WIDTH);
		expect(rendersOf(oldest)).toHaveLength(1);

		// 挤进一个新键：没被碰过的第二老的键被淘汰，被碰过的留着。
		state.component?.render(FIRST_WIDTH + MARKDOWN_CACHE_LIMIT);
		state.component?.render(FIRST_WIDTH + 1);
		expect(rendersOf(secondOldest)).toHaveLength(2);
		state.component?.render(FIRST_WIDTH);
		expect(rendersOf(oldest)).toHaveLength(1);
		await keep(pending, state);
	});
});
