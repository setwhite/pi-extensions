import { evaluate, sendCommand } from "./debugger.js";
import { assertVisible, click } from "./pointer.js";

/** CDP 的 modifiers 位。 */
const ALT = 1;
const CTRL = 2;
const META = 4;
const SHIFT = 8;

const MODIFIERS = {
	alt: ALT,
	option: ALT,
	ctrl: CTRL,
	control: CTRL,
	meta: META,
	cmd: META,
	command: META,
	shift: SHIFT,
};

/** 修饰键本身的事件表。按下顺序 Meta、Ctrl、Alt、Shift，松开反过来。 */
const MODIFIER_KEYS = [
	{ bit: META, key: "Meta", code: "MetaLeft", vk: 91 },
	{ bit: CTRL, key: "Control", code: "ControlLeft", vk: 17 },
	{ bit: ALT, key: "Alt", code: "AltLeft", vk: 18 },
	{ bit: SHIFT, key: "Shift", code: "ShiftLeft", vk: 16 },
];

/** 非可打印键。text 是按下时 Chrome 插入的字符。 */
const SPECIAL = {
	Enter: { code: "Enter", vk: 13, text: "\r" },
	Tab: { code: "Tab", vk: 9, text: "\t" },
	Backspace: { code: "Backspace", vk: 8, text: "" },
	Delete: { code: "Delete", vk: 46, text: "" },
	Escape: { code: "Escape", vk: 27, text: "" },
	ArrowLeft: { code: "ArrowLeft", vk: 37, text: "" },
	ArrowUp: { code: "ArrowUp", vk: 38, text: "" },
	ArrowRight: { code: "ArrowRight", vk: 39, text: "" },
	ArrowDown: { code: "ArrowDown", vk: 40, text: "" },
	Home: { code: "Home", vk: 36, text: "" },
	End: { code: "End", vk: 35, text: "" },
	PageUp: { code: "PageUp", vk: 33, text: "" },
	PageDown: { code: "PageDown", vk: 34, text: "" },
};

/** 可打印字符到物理键位。Shift 变体与基准键共用 code 与键码。 */
const PRINTABLE = {
	" ": { code: "Space", vk: 32 },
	"`": { code: "Backquote", vk: 192 },
	"~": { code: "Backquote", vk: 192 },
	"-": { code: "Minus", vk: 189 },
	_: { code: "Minus", vk: 189 },
	"=": { code: "Equal", vk: 187 },
	"+": { code: "Equal", vk: 187 },
	"[": { code: "BracketLeft", vk: 219 },
	"{": { code: "BracketLeft", vk: 219 },
	"]": { code: "BracketRight", vk: 221 },
	"}": { code: "BracketRight", vk: 221 },
	"\\": { code: "Backslash", vk: 220 },
	"|": { code: "Backslash", vk: 220 },
	";": { code: "Semicolon", vk: 186 },
	":": { code: "Semicolon", vk: 186 },
	"'": { code: "Quote", vk: 222 },
	'"': { code: "Quote", vk: 222 },
	",": { code: "Comma", vk: 188 },
	"<": { code: "Comma", vk: 188 },
	".": { code: "Period", vk: 190 },
	">": { code: "Period", vk: 190 },
	"/": { code: "Slash", vk: 191 },
	"?": { code: "Slash", vk: 191 },
	"!": { code: "Digit1", vk: 49 },
	"@": { code: "Digit2", vk: 50 },
	"#": { code: "Digit3", vk: 51 },
	$: { code: "Digit4", vk: 52 },
	"%": { code: "Digit5", vk: 53 },
	"^": { code: "Digit6", vk: 54 },
	"&": { code: "Digit7", vk: 55 },
	"*": { code: "Digit8", vk: 56 },
	"(": { code: "Digit9", vk: 57 },
	")": { code: "Digit0", vk: 48 },
};

/**
 * 按键一次。组合键写成 `Ctrl+A`。
 * 单字符键按 `KeyboardEvent.key` 原样发：`a` 与 `A` 是两个不同的键，大写字母自己带 text。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @param {string} params.key 单个键或组合键
 * @param {string} [params.selector] 可选定位：CSS 选择器
 * @param {number} [params.x] 可选定位：视口坐标 x
 * @param {number} [params.y] 可选定位：视口坐标 y
 * @returns {Promise<{ key: string, modifiers: number }>}
 */
export async function press({ tabId, key, ...target } = {}) {
	const { modifiers, info } = requireKey(key);
	if (hasTarget(target)) await click({ tabId, ...target });
	else await assertVisible(tabId);
	const shortcut = (modifiers & (ALT | CTRL | META)) !== 0;
	await dispatchChord(tabId, info, {
		type: shortcut ? "rawKeyDown" : "keyDown",
		modifiers,
		text: shortcut ? "" : info.text,
	});
	return { key: info.key, modifiers };
}

/** 解析键名，认不出就抛 `bad_args`。先输入后按键的动作要在输入前调它，否则报参数错时文字已经进了页面。 */
export function requireKey(key) {
	const chord = parseChord(key);
	const info = keyInfo(chord.key);
	if (!info) throw new Error(`bad_args: unknown key: ${chord.key}`);
	return { modifiers: chord.modifiers, info };
}

/**
 * 在焦点元素上输入文本。默认整段插入，只有显式要求时才逐字符发键。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @param {string} params.text 要输入的文本
 * @param {boolean} [params.perCharacter] 逐字符发键
 * @param {boolean} [params.replace] 先清空焦点元素的内容
 * @param {string} [params.selector] 可选定位：CSS 选择器
 * @param {number} [params.x] 可选定位：视口坐标 x
 * @param {number} [params.y] 可选定位：视口坐标 y
 * @returns {Promise<{ length: number, mode: string }>}
 */
export async function type({
	tabId,
	text = "",
	replace = false,
	perCharacter = false,
	...target
} = {}) {
	if (typeof text !== "string")
		throw new Error("bad_args: text must be a string");
	if (hasTarget(target)) await click({ tabId, ...target });
	else await assertVisible(tabId);
	if (replace) {
		await target.verify?.();
		await selectAllAndDelete(tabId);
	}
	const chars = Array.from(text);
	if (chars.length === 0) return { length: 0, mode: "none" };
	// 点击落在字段中间，光标就在中间。不先移到末尾，追加会变成插进正文。
	// 焦点在 iframe 编辑器或别处时不挪光标：按键照发，由页面决定收不收。
	if (!replace && (await focusedKind(tabId)) !== "none")
		await moveCaretToEnd(tabId);
	if (perCharacter !== true) {
		await sendCommand(tabId, "Input.insertText", { text });
		return { length: chars.length, mode: "insertText" };
	}
	for (const char of chars) await typeChar(tabId, char);
	return { length: chars.length, mode: "keys" };
}

/**
 * 逐字段填充：先点击字段聚焦，再整体替换内容。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @param {Array<{ selector?: string, x?: number, y?: number, locate?: () => Promise<object>, value: string }>} params.fields 字段列表；带 ref 的字段用 `locate` 在点击前换成坐标
 * @returns {Promise<{ filled: string[] }>} 已填写的定位
 */
export async function fill({ tabId, fields } = {}) {
	if (!Array.isArray(fields) || fields.length === 0)
		throw new Error("bad_args: fields must be a non-empty array");
	for (const field of fields) {
		if (typeof field?.locate !== "function") fieldTarget(field);
		if (typeof field.value !== "string")
			throw new Error("bad_args: every field needs a string value");
	}
	const filled = [];
	for (const field of fields) {
		const target =
			typeof field.locate === "function"
				? await field.locate()
				: fieldTarget(field);
		await type({ tabId, ...target, text: field.value, replace: true });
		filled.push(field.selector ?? field.ref ?? `${target.x},${target.y}`);
	}
	return { filled };
}

/** 可选定位：出现任一目标字段就交给点击校验，不能悄悄当成无定位。 */
function hasTarget(target) {
	return (
		Object.hasOwn(target, "ref") ||
		Object.hasOwn(target, "selector") ||
		Object.hasOwn(target, "x") ||
		Object.hasOwn(target, "y")
	);
}

/** 字段定位：坐标优先，其次 selector。ref 由 dispatch 的 `locate` 在点击前换成坐标。 */
function fieldTarget(field) {
	if (Number.isFinite(field?.x) && Number.isFinite(field?.y))
		return { x: field.x, y: field.y };
	if (typeof field?.selector === "string" && field.selector !== "")
		return { selector: field.selector };
	throw new Error("bad_args: every field needs a ref, selector or x+y");
}

/** 把光标移到末尾。编辑命令与平台无关，输入框与 contenteditable 都认。 */
async function moveCaretToEnd(tabId) {
	await dispatchKey(
		tabId,
		{ key: "End", code: "End", vk: 35 },
		{ type: "rawKeyDown", commands: ["moveToEndOfDocument"] },
	);
}

/** 用 Chrome 的 selectAll 编辑命令选中，再发一次删除。命令与平台无关。 */
async function selectAllAndDelete(tabId) {
	await dispatchChord(
		tabId,
		{ key: "a", code: "KeyA", vk: 65 },
		{ type: "rawKeyDown", modifiers: CTRL, text: "", commands: ["selectAll"] },
	);
	await dispatchKey(tabId, { key: "Delete", code: "Delete", vk: 46 });
}

/**
 * 发一对键事件。所有键盘事件的载荷只在这里拼。
 * keyUp 不带 text 与 commands：文本与编辑命令只在按下时生效。
 * @param {number} tabId 标签 id
 * @param {{ key: string, code: string, vk: number, text?: string }} info 键位信息
 * @param {{ type?: string, modifiers?: number, text?: string, commands?: string[] }} [options] 事件选项
 * @returns {Promise<void>}
 */
async function dispatchKey(
	tabId,
	info,
	{ type = "keyDown", modifiers = 0, text = info.text ?? "", commands } = {},
) {
	const event = {
		type,
		key: info.key,
		code: info.code,
		windowsVirtualKeyCode: info.vk,
		modifiers,
		text,
		unmodifiedText: text,
	};
	if (commands) event.commands = commands;
	await sendCommand(tabId, "Input.dispatchKeyEvent", event);
	await sendCommand(tabId, "Input.dispatchKeyEvent", {
		type: "keyUp",
		key: info.key,
		code: info.code,
		windowsVirtualKeyCode: info.vk,
		modifiers,
	});
}

/**
 * 发组合键：先按下修饰键，再发主键的一对事件，最后逆序松开修饰键。
 * 修饰位同时写进每个事件：CDP 不会因为按了 Control 就替后续事件改 modifiers。
 */
async function dispatchChord(
	tabId,
	info,
	{ type = "keyDown", modifiers = 0, text = "", commands } = {},
) {
	const pressed = MODIFIER_KEYS.filter(
		(modifier) => (modifiers & modifier.bit) !== 0,
	);
	// modifiers 表示事件前已按住的修饰键。Control 按下时若已带 Ctrl 位，
	// Chrome 会吞掉这次 keydown，所以按顺序累积已按住的位。
	let held = 0;
	for (const modifier of pressed) {
		await sendCommand(tabId, "Input.dispatchKeyEvent", {
			type: "keyDown",
			key: modifier.key,
			code: modifier.code,
			windowsVirtualKeyCode: modifier.vk,
			modifiers: held,
		});
		held |= modifier.bit;
	}
	await dispatchKey(tabId, info, { type, modifiers, text, commands });
	// 松开一个修饰键时，其余仍按住的位保留：页面读 keyup 的 ctrlKey 才准。
	held = modifiers;
	for (const modifier of pressed.reverse()) {
		held &= ~modifier.bit;
		await sendCommand(tabId, "Input.dispatchKeyEvent", {
			type: "keyUp",
			key: modifier.key,
			code: modifier.code,
			windowsVirtualKeyCode: modifier.vk,
			modifiers: held,
		});
	}
}

/** 焦点元素的类别：可编辑正文、输入框，或都不是（比如焦点在 iframe 里）。 */
async function focusedKind(tabId) {
	const kind = await evaluate(
		tabId,
		'(() => { const el = document.activeElement; if (el === null) return "none"; if (el.isContentEditable === true) return "editable"; return el.tagName === "INPUT" || el.tagName === "TEXTAREA" ? "field" : "none"; })()',
	);
	return kind === "editable" || kind === "field" ? kind : "none";
}

/** 键位表外的字符（中文、emoji）只带 text，靠 Chrome 插入。 */
async function typeChar(tabId, char) {
	const info = keyInfo(char) ?? { key: char, code: "", vk: 0 };
	await dispatchKey(tabId, info, { text: char });
}

/**
 * 拆组合键。
 * 末段保留大小写，按浏览器的 `KeyboardEvent.key` 语义交给 {@link keyInfo}：
 * 不按 Shift 报 `a`，按了报 `A`。调用方（`page.key` 与 `page.type` 的 `key`）
 * 把模型给的 key 原样转进来，不替它规范大小写，所以这里也不能改：统一转大写会让
 * `press { key: "a" }` 打出 `A`，也让 `Ctrl+A` 与 `Ctrl+Shift+A` 变成同一个事件。
 */
function parseChord(key) {
	if (typeof key !== "string") throw new Error("bad_args: key is required");
	const parts = key.split("+");
	const raw = parts.pop() ?? "";
	// 单个空格就是空格键本身，不能交给 trim 吃掉。
	const name = raw === " " ? raw : raw.trim();
	if (name === "") throw new Error("bad_args: key is required");
	let modifiers = 0;
	for (const part of parts) {
		const bit = MODIFIERS[part.trim().toLowerCase()];
		if (bit === undefined)
			throw new Error(`bad_args: unknown modifier: ${part.trim()}`);
		modifiers |= bit;
	}
	return { key: name, modifiers };
}

/**
 * 键位表查询。表外的键名返回 null。
 * `Space` 只是入参写法：浏览器里空格键的 `KeyboardEvent.key` 是 `" "`，事件里按那个发。
 */
function keyInfo(key) {
	const name = key === "Space" ? " " : key;
	const special = SPECIAL[name];
	if (special)
		return {
			key: name,
			code: special.code,
			vk: special.vk,
			text: special.text,
		};
	const printable = PRINTABLE[name];
	if (printable)
		return { key: name, code: printable.code, vk: printable.vk, text: name };
	// F1-F12 的键码从 112 起连号，且不产生 text。
	const fn = /^F([1-9]|1[0-2])$/.exec(name);
	if (fn) return { key: name, code: name, vk: 111 + Number(fn[1]), text: "" };
	if (/^[A-Z]$/.test(name))
		return {
			key: name,
			code: `Key${name}`,
			vk: name.charCodeAt(0),
			text: name,
		};
	if (/^[a-z]$/.test(name))
		return {
			key: name,
			code: `Key${name.toUpperCase()}`,
			vk: name.toUpperCase().charCodeAt(0),
			text: name,
		};
	if (/^[0-9]$/.test(name))
		return {
			key: name,
			code: `Digit${name}`,
			vk: name.charCodeAt(0),
			text: name,
		};
	return null;
}
