import { DEFAULTS, TOOL_NAME } from "./defaults.ts";
import { isKeyId, SHORTCUT_OFF } from "./key.ts";
import type { OverlayWidth } from "./types.ts";

type Raw = Record<string, unknown>;

export function readGroup(value: unknown, path: string, errors: string[]): Raw {
	if (value === undefined) return {};
	if (isRecord(value)) return value;
	errors.push(`${path}: expected object, got ${describe(value)}`);
	return {};
}

export function checkKeys(
	raw: Raw,
	path: string,
	known: readonly string[],
	errors: string[],
	moved: Record<string, string> = {},
): void {
	for (const key of Object.keys(raw)) {
		if (known.includes(key)) continue;
		const at = `${path === "" ? "" : `${path}.`}${key}`;
		const replacement = moved[key];
		errors.push(
			replacement === undefined
				? `${at}: unknown key`
				: `${at}: removed; use ${replacement}`,
		);
	}
}

export function readNumber(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: number,
	min: number,
	max: number,
): number {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "number" || !Number.isInteger(value)) {
		errors.push(
			`${path}: ${typeof value === "number" ? `expected integer, got ${value}` : `expected number, got ${describe(value)}`}`,
		);
		return fallback;
	}
	return Math.min(max, Math.max(min, value));
}

export function readWidth(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
): OverlayWidth {
	const value = raw[key];
	if (value === undefined) return DEFAULTS.ui.overlay.width;
	if (typeof value === "number") {
		if (Number.isInteger(value) && value > 0) return value;
		errors.push(
			`${path}: expected positive integer or percentage, got ${value}`,
		);
		return DEFAULTS.ui.overlay.width;
	}
	if (typeof value === "string") {
		const percent = /^(\d+)%$/.exec(value);
		const size = percent === null ? 0 : Number(percent[1]);
		if (size > 0 && size <= 100) return value as `${number}%`;
		// 超过 100% 不是分寸问题：宿主要么截断要么溢出，与数值越界同一出口
		if (size > 100) {
			errors.push(
				`${path}: expected positive integer or percentage at most "100%", got ${describe(value)}`,
			);
			return DEFAULTS.ui.overlay.width;
		}
	}
	errors.push(
		`${path}: expected positive integer or percentage like "50%", got ${describe(value)}`,
	);
	return DEFAULTS.ui.overlay.width;
}

/** 键名写错时 matchesKey 一律返回 false：快捷键会静默失效，所以按类型错处理。 */
export function readShortcut(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: string,
): string {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value === "string" && (value === SHORTCUT_OFF || isKeyId(value)))
		return value;
	errors.push(
		`${path}: expected a key name like "alt+t", or "off", got ${describe(value)}`,
	);
	return fallback;
}

export function readPositiveInt(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: number,
): number {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "number") {
		errors.push(`${path}: expected number, got ${describe(value)}`);
		return fallback;
	}
	if (!Number.isInteger(value)) {
		errors.push(`${path}: expected integer, got ${value}`);
		return fallback;
	}
	if (value <= 0) {
		errors.push(`${path}: expected positive integer, got ${value}`);
		return fallback;
	}
	return value;
}

export function readNonNegativeInt(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: number,
): number {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "number") {
		errors.push(`${path}: expected number, got ${describe(value)}`);
		return fallback;
	}
	if (!Number.isInteger(value)) {
		errors.push(`${path}: expected integer, got ${value}`);
		return fallback;
	}
	if (value < 0) {
		errors.push(`${path}: expected non-negative integer, got ${value}`);
		return fallback;
	}
	return value;
}

export function readBoolean(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: boolean,
): boolean {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "boolean") {
		errors.push(`${path}: expected boolean, got ${describe(value)}`);
		return fallback;
	}
	return value;
}

export function readString(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: string,
): string {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "string") {
		errors.push(`${path}: expected string, got ${describe(value)}`);
		return fallback;
	}
	return value;
}

export function readName(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: string,
): string {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "string" || !TOOL_NAME.test(value)) {
		errors.push(
			`${path}: expected a name starting with a letter and containing only letters, digits or underscores, got ${describe(value)}`,
		);
		return fallback;
	}
	return value;
}

export function readEnum<T extends string>(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: T,
	values: readonly T[],
): T {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "string" || !values.includes(value as T)) {
		errors.push(
			`${path}: expected one of ${values.join(" | ")}, got ${describe(value)}`,
		);
		return fallback;
	}
	return value as T;
}

export function readStringArray(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: string[],
): string[] {
	const value = raw[key];
	if (value === undefined) return [...fallback];
	if (!Array.isArray(value)) {
		errors.push(`${path}: expected array of strings, got ${describe(value)}`);
		return [...fallback];
	}
	const items: string[] = [];
	for (const [index, item] of value.entries()) {
		if (typeof item === "string") items.push(item);
		else
			errors.push(`${path}[${index}]: expected string, got ${describe(item)}`);
	}
	return items;
}

export function isRecord(value: unknown): value is Raw {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function describe(value: unknown): string {
	if (typeof value === "string") return echo(value);
	if (value === null || typeof value !== "object") return String(value);
	if (Array.isArray(value)) return `array of ${value.length}`;
	const keys = Object.keys(value);
	return `object with keys ${keys.length === 0 ? "(none)" : keys.join(", ")}`;
}

export const ECHO_LIMIT = 32;

export function echo(value: string): string {
	const chars = Array.from(value);
	return chars.length <= ECHO_LIMIT
		? JSON.stringify(value)
		: `${JSON.stringify(chars.slice(0, ECHO_LIMIT).join(""))}…`;
}
