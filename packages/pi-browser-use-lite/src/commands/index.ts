/**
 * `/chrome` 命令：authorize、attach 与 status。
 * 只有 attach 会发浏览器命令；attach 必须由已授权且有交互 UI 的用户选择并确认窗口。
 * 子命令文本由 {@link ChromeCommand.run} 返回，打印交给入口的 ui.notify。
 */

import { fileURLToPath } from "node:url";
import type { Bridge } from "../bridge/index.ts";
import type { SessionPolicy } from "../policy/index.ts";

/** 命令层用到的桥：起桥、问状态与 attach 的内部命令。 */
export type ChromeBridge = Pick<Bridge, "start" | "describe" | "send">;

/** 命令层读写的会话 target，与 tools/exec 的 SessionTarget 结构一致。 */
export interface CommandTarget {
	get(): number | undefined;
	set(id: number): void;
	clear(): void;
}

/** 交互对话框接口，形状与 pi 的 ctx.ui 对应；命令层不引 TUI 类型。 */
export interface CommandUi {
	hasUI: boolean;
	select(title: string, options: string[]): Promise<string | undefined>;
	confirm(title: string, message: string): Promise<boolean>;
}

export interface ChromeCommandContext {
	ui?: CommandUi;
	sessionKey?: string;
}

export interface ChromeCommandDeps {
	policy: SessionPolicy;
	bridge: ChromeBridge;
	/** 宿主版本，用 `HOST_VERSION`。 */
	hostVersion: string;
	/** 本会话的自动化 target。attach 写、status 读。 */
	target?: CommandTarget;
	/** 兼容只读的调用方：没有 target 对象时用来报告状态。 */
	targetId?: () => number | undefined;
}

export interface ChromeCommand {
	/** 跑一条子命令，返回要打印的文本。 */
	run(args: string, context?: ChromeCommandContext): Promise<string>;
}

/** 装扩展的三步。`/chrome status` 未连上时打印它。 */
export const INSTALL_STEPS = [
	"hint: load the unpacked extension, then run /chrome status again",
	"1. open chrome://extensions and turn on Developer mode",
	`2. click Load unpacked and pick ${fileURLToPath(new URL("../../browser-extension/", import.meta.url))}`,
	"3. leave the extension enabled; it polls the bridge by itself",
].join("\n");

const SUBCOMMANDS = [
	"/chrome authorize on|off",
	"/chrome attach",
	"/chrome status",
].join("\n");

/** 一条参数补全。形状与 pi 的 `AutocompleteItem` 一致，命令层不引 TUI 类型。 */
export interface ChromeCompletion {
	value: string;
	label: string;
	description: string;
}

/** 整条子命令加一句说明，顺序即补全列表的顺序。 */
const COMPLETIONS: ReadonlyArray<readonly [string, string]> = [
	["authorize on", "unlock the tools for this session"],
	["authorize off", "lock the tools until the next authorize on"],
	["attach", "choose one user window to control in this session"],
	["status", "print host, extension, authorization, bridge and target state"],
];

/**
 * `/chrome` 的参数补全：按整条子命令做前缀匹配，打到 `authorize ` 只剩 on 与 off。
 * 一个都没匹配上返回 null，让 pi 用它的默认补全。
 */
export function completeChromeArgument(
	prefix: string,
): ChromeCompletion[] | null {
	const typed = prefix.trimStart();
	const items = COMPLETIONS.filter(([value]) => value.startsWith(typed)).map(
		([value, description]) => ({ value, label: value, description }),
	);
	return items.length > 0 ? items : null;
}

export function createChromeCommand(deps: ChromeCommandDeps): ChromeCommand {
	return {
		run: async (args, context = {}) => {
			const trimmed = args.trim();
			if (trimmed === "") return SUBCOMMANDS;
			const [verb, value] = trimmed.split(/\s+/);
			if (verb === "authorize") return toggleAuthorize(deps, value);
			if (verb === "attach") return attachWindow(deps, context);
			if (verb === "status") return statusOf(deps);
			return `bad_args: unknown subcommand: ${trimmed}\nhint: run /chrome for the list`;
		},
	};
}

/**
 * 授权是用户的意图，与扩展此刻连没连上无关。连接状态只由 `/chrome status` 报。
 */
async function toggleAuthorize(
	deps: ChromeCommandDeps,
	value: string | undefined,
): Promise<string> {
	const on = flagOf(value);
	if (on === undefined) return usage("authorize on|off");
	if (!on) {
		deps.policy.authorize(false);
		return "authorized: off";
	}

	await deps.bridge.start();
	deps.policy.authorize(true);
	return "authorized: on";
}

interface WindowCandidate {
	id: number;
	title: string;
	url: string;
	httpTabs: number;
}

interface TabInfo {
	id: number;
	title: string;
	url: string;
}

/**
 * 用户显式接管：只在已授权且有交互 UI 时打开选择与确认对话框。
 * 候选清单只给用户看；任何失败或成功文本都只提到选中的窗口，不回显其他窗口。
 * 再次执行会接管另一个窗口并释放旧窗口，因此不提供 detach。
 */
async function attachWindow(
	deps: ChromeCommandDeps,
	context: ChromeCommandContext,
): Promise<string> {
	if (!deps.policy.authorized) return lockedText();
	const { sessionKey, ui } = context;
	if (!ui?.hasUI)
		return "bad_args: /chrome attach needs an interactive UI\nhint: run it in TUI or RPC mode";
	if (!sessionKey) return "bad_args: sessionKey is required";
	await deps.bridge.start();
	if (!(await deps.bridge.describe()).connected)
		return "bridge_unreachable: no extension is connected\nhint: run /chrome status";

	let candidates: WindowCandidate[];
	try {
		candidates = windowsOf(
			await deps.bridge.send("window.candidates", { sessionKey }),
		);
	} catch (cause) {
		return commandError(cause);
	}
	if (candidates.length === 0) return "no attachable HTTP(S) windows";
	const labels = candidates.map(windowLabel);
	const choice = await ui.select(
		"Choose a window to attach to this Pi session:",
		labels,
	);
	if (choice === undefined) return "attach cancelled";
	const selected = candidates[labels.indexOf(choice)];
	if (selected === undefined) return "attach cancelled";
	if (!deps.policy.authorized) return lockedText();
	const confirmed = await ui.confirm(
		"Attach this window?",
		[
			windowLabel(selected),
			"This session can read and act on HTTP(S) tabs in the window, including tabs opened there later, through the tools and raw CDP; this is not a sandbox.",
			"The tabs will stay open after switching windows and when the session ends.",
		].join("\n"),
	);
	if (!confirmed) return "attach cancelled";
	if (!deps.policy.authorized) return lockedText();
	try {
		const result = await deps.bridge.send("window.attach", {
			sessionKey,
			windowId: selected.id,
			expectedUrl: selected.url,
		});
		const record = recordOf(result);
		const attached = tabOf(record?.tab);
		const windowId = record?.windowId;
		const httpTabs = record?.httpTabs;
		if (
			typeof windowId !== "number" ||
			!Number.isInteger(windowId) ||
			attached === undefined ||
			typeof httpTabs !== "number" ||
			!Number.isInteger(httpTabs)
		)
			return "page_error: the extension did not report the attached window";
		deps.target?.set(attached.id);
		return `attached: ${windowLabel({ id: windowId, title: attached.title, url: attached.url, httpTabs })}`;
	} catch (cause) {
		return commandError(cause);
	}
}

function lockedText(): string {
	return "locked: browser control is locked\nhint: Run /chrome authorize on";
}

function clip(value: string, max: number): string {
	const line = value.replace(/\s+/g, " ").trim();
	return line.length > max ? `${line.slice(0, max)}…` : line;
}

function windowLabel(candidate: WindowCandidate): string {
	const count = `${candidate.httpTabs} HTTP(S) tab${candidate.httpTabs === 1 ? "" : "s"}`;
	return `window #${candidate.id} — ${count} — ${clip(candidate.title || "(no title)", 80)} — ${clip(candidate.url, 160)}`;
}

function windowsOf(result: unknown): WindowCandidate[] {
	const windows = recordOf(result)?.windows;
	if (!Array.isArray(windows)) return [];
	return windows.flatMap((item) => {
		const candidate = windowCandidateOf(item);
		return candidate === undefined ? [] : [candidate];
	});
}

function windowCandidateOf(value: unknown): WindowCandidate | undefined {
	const record = recordOf(value);
	if (
		record === undefined ||
		typeof record.id !== "number" ||
		!Number.isInteger(record.id) ||
		typeof record.url !== "string" ||
		!/^https?:\/\//i.test(record.url) ||
		typeof record.httpTabs !== "number" ||
		!Number.isInteger(record.httpTabs) ||
		record.httpTabs < 1
	)
		return undefined;
	return {
		id: record.id,
		title: typeof record.title === "string" ? record.title : "",
		url: record.url,
		httpTabs: record.httpTabs,
	};
}

function tabOf(value: unknown): TabInfo | undefined {
	const record = recordOf(value);
	if (
		record === undefined ||
		typeof record.id !== "number" ||
		!Number.isInteger(record.id) ||
		typeof record.url !== "string" ||
		!/^https?:\/\//i.test(record.url)
	)
		return undefined;
	return {
		id: record.id,
		title: typeof record.title === "string" ? record.title : "",
		url: record.url,
	};
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null
		? (value as Record<string, unknown>)
		: undefined;
}

function commandError(cause: unknown): string {
	const details = recordOf(recordOf(cause)?.details);
	const error = recordOf(details?.error);
	if (typeof error?.class === "string" && typeof error.message === "string")
		return `${error.class}: ${error.message}`;
	return cause instanceof Error
		? `page_error: ${cause.message}`
		: `page_error: ${String(cause)}`;
}

/** 状态行：桥的四项来自 `bridge.status()`，授权来自会话，target 来自宿主会话状态。 */
async function statusOf(deps: ChromeCommandDeps): Promise<string> {
	await deps.bridge.start();
	const bridge = await deps.bridge.describe();
	const target = deps.target?.get() ?? deps.targetId?.();
	const lines = [
		`host: ${deps.hostVersion}`,
		`extension: ${bridge.extensionVersion ?? "not connected"}`,
		`authorized: ${deps.policy.authorized ? "on" : "off"}`,
		`bridge: ${bridge.mode}`,
		`port: ${new URL(bridge.url).port}`,
		`connected: ${bridge.connected ? "yes" : "no"}`,
		`queued: ${bridge.queuedCommands}`,
		`target: ${target ?? "none"}`,
	];
	if (!bridge.connected) lines.push(INSTALL_STEPS);
	return lines.join("\n");
}

function flagOf(value: string | undefined): boolean | undefined {
	if (value === "on") return true;
	if (value === "off") return false;
	return undefined;
}

function usage(usage: string): string {
	return `bad_args: expected /chrome ${usage}\nhint: run /chrome for the list`;
}
