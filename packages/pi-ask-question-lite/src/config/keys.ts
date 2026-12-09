import { DEFAULTS } from "./defaults.ts";
import { type Raw, readString } from "./reader.ts";
import type { Config } from "./types.ts";

const SPECIAL_KEYS = new Set([
	"escape",
	"esc",
	"enter",
	"return",
	"tab",
	"space",
	"backspace",
	"delete",
	"insert",
	"clear",
	"home",
	"end",
	"pageUp",
	"pageDown",
	"up",
	"down",
	"left",
	"right",
	...Array.from({ length: 12 }, (_value, index) => `f${index + 1}`),
]);

const SYMBOL_KEYS = new Set("`-=[]\\;',./!@#$%^&*()_|~{}:<>?".split(""));

/** 修饰键只能按这个顺序写：与 matchesKey 的 KeyId 一致，也避免 shift+ctrl 这类两种写法。 */
const MODIFIERS = ["ctrl", "shift", "alt", "super"] as const;

/** 组件里写死的导航键，以及它们在老终端里的同义控制字符。 */
const RESERVED_KEYS = new Map([
	["up", "up"],
	["down", "down"],
	["left", "left"],
	["right", "right"],
	["tab", "tab"],
	["shift+tab", "shift+tab"],
	["enter", "enter"],
	["return", "enter"],
	["escape", "escape"],
	["esc", "escape"],
	["space", "space"],
	["1", "1"],
	["2", "2"],
	["3", "3"],
	["4", "4"],
	["5", "5"],
	["6", "6"],
	["7", "7"],
	["8", "8"],
	["9", "9"],
	// 老终端把控制字符当别名：ctrl+m 与 ctrl+j 发 \r，ctrl+i 发 \t，ctrl+[ 发 ESC。
	["ctrl+m", "enter"],
	["ctrl+j", "enter"],
	["ctrl+i", "tab"],
	["ctrl+[", "escape"],
	["ctrl+h", "backspace"],
]);

const KEY_NAMES = ["annotate", "submitEarly", "collapse"] as const;
type KeyName = (typeof KEY_NAMES)[number];

/**
 * 三个键同一套校验：格式、保留键、两两重复。格式不严会让 matchesKey 静默失效。
 * `keys.collapse` 额外接受 "off"。
 */
export function readKeys(input: Raw, errors: string[]): Config["keys"] {
	// 先铺默认值：写错的那个键退回默认值，冲突检查才拿得到可比的值。
	const values: Record<KeyName, string> = { ...DEFAULTS.keys };
	for (const name of KEY_NAMES)
		values[name] = readKey(input[name], name, errors);
	checkKeyConflicts(
		values,
		new Set(KEY_NAMES.filter((name) => input[name] !== undefined)),
		errors,
	);
	return values;
}

function readKey(value: unknown, name: KeyName, errors: string[]): string {
	const fallback = DEFAULTS.keys[name];
	const path = `keys.${name}`;
	const text = readString(value, path, errors);
	if (text === undefined) return fallback;
	// 只有折叠键能关掉；annotate / submitEarly 是必用键。
	const allowOff = name === "collapse";
	if (allowOff && text === "off") return text;
	const problem = keyProblem(text, allowOff);
	if (problem !== undefined) {
		errors.push(`${path}: ${problem}`);
		return fallback;
	}
	const reserved = RESERVED_KEYS.get(text);
	if (reserved !== undefined) {
		errors.push(`${path}: "${text}" is reserved for ${reserved}`);
		return fallback;
	}
	return text;
}

/** 报在写错的那个键上；两个都显式配了就报后一个（annotate → submitEarly → collapse）。 */
function checkKeyConflicts(
	values: Record<KeyName, string>,
	configured: ReadonlySet<KeyName>,
	errors: string[],
): void {
	for (const [index, first] of KEY_NAMES.entries())
		for (const second of KEY_NAMES.slice(index + 1)) {
			if (values[first] !== values[second]) continue;
			const target =
				configured.has(first) && !configured.has(second) ? first : second;
			const other = target === first ? second : first;
			errors.push(
				`keys.${target}: "${values[target]}" conflicts with keys.${other}`,
			);
		}
}

function keyProblem(text: string, allowOff: boolean): string | undefined {
	const parts = text.split("+");
	const base = parts.pop() ?? "";
	if (!isBaseKey(base))
		return `expected a key like "ctrl+]"${allowOff ? ' or "off"' : ""}, got "${text}"`;
	let previous = -1;
	for (const part of parts) {
		const index = MODIFIERS.indexOf(part as (typeof MODIFIERS)[number]);
		if (index <= previous)
			return `expected modifiers in ctrl+shift+alt+super order, got "${text}"`;
		previous = index;
	}
	return undefined;
}

function isBaseKey(text: string): boolean {
	if (/^[a-z0-9]$/.test(text)) return true;
	return SPECIAL_KEYS.has(text) || SYMBOL_KEYS.has(text);
}
