/** 单个对象分组的字段读取：类型错、越界、未知字段都记进 faults，值回落到默认。 */

import { type Mode, TOOL_MODES } from "./settings.ts";

export interface Fault {
	readonly path: string;
	readonly message: string;
}

export type Raw = Record<string, unknown>;

export function isRaw(value: unknown): value is Raw {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class Group {
	readonly path: string;
	readonly raw: Raw;
	private readonly faults: Fault[];

	constructor(path: string, raw: Raw, faults: Fault[]) {
		this.path = path;
		this.raw = raw;
		this.faults = faults;
	}

	/** 合法键就取默认值对象的字段名，省得再抄一份键表。 */
	unknownFields(known: object, alsoKnown: readonly string[] = []): void {
		const accepted = new Set([...Object.keys(known), ...alsoKnown]);
		for (const key of Object.keys(this.raw)) {
			if (!accepted.has(key)) this.report(key, "unknown field");
		}
	}

	child(key: string): Group {
		const value = this.raw[key];
		if (value === undefined) return new Group(this.at(key), {}, this.faults);
		if (!isRaw(value)) {
			this.report(key, "expected an object");
			return new Group(this.at(key), {}, this.faults);
		}
		return new Group(this.at(key), value, this.faults);
	}

	integer(key: string, fallback: number, min: number): number {
		const value = this.raw[key];
		if (value === undefined) return fallback;
		if (typeof value !== "number" || !Number.isInteger(value)) {
			this.report(key, "expected an integer");
			return fallback;
		}
		if (value < min) {
			const bound = min > 0 ? `an integer >= ${min}` : "a non-negative integer";
			this.report(key, `expected ${bound}`);
			return fallback;
		}
		return value;
	}

	boolean(key: string, fallback: boolean): boolean {
		const value = this.raw[key];
		if (value === undefined) return fallback;
		if (typeof value !== "boolean") {
			this.report(key, "expected a boolean");
			return fallback;
		}
		return value;
	}

	text(key: string, fallback: string): string {
		const value = this.raw[key];
		if (value === undefined) return fallback;
		if (typeof value !== "string") {
			this.report(key, "expected a string");
			return fallback;
		}
		return value;
	}

	optionalText(key: string): string | undefined {
		const value = this.raw[key];
		if (value === undefined) return undefined;
		if (typeof value !== "string") {
			this.report(key, "expected a string");
			return undefined;
		}
		return value;
	}

	mode(key: string, fallback: Mode): Mode {
		const value = this.raw[key];
		if (value === undefined) return fallback;
		if (
			typeof value !== "string" ||
			!(TOOL_MODES as readonly string[]).includes(value)
		) {
			const modes = TOOL_MODES.map((mode) => JSON.stringify(mode)).join(" or ");
			this.report(key, `expected ${modes}`);
			return fallback;
		}
		return value as Mode;
	}

	models(key: string, fallback: readonly string[]): string[] {
		const value = this.raw[key];
		if (value === undefined) return [...fallback];
		if (!Array.isArray(value)) {
			this.report(key, "expected an array");
			return [...fallback];
		}
		const picked: string[] = [];
		const seen = new Set<string>();
		for (const [index, item] of value.entries()) {
			if (typeof item !== "string" || item.trim() === "") {
				this.report(key, "expected a non-empty string", index);
			} else if (seen.has(item)) {
				this.report(key, `duplicate model ${JSON.stringify(item)}`, index);
			} else {
				seen.add(item);
				picked.push(item);
			}
		}
		return picked;
	}

	referenceTemplate(key: string, fallback: string): string {
		const value = this.text(key, fallback);
		for (const placeholder of ["{topic}", "{path}"]) {
			if (!value.includes(placeholder)) {
				this.report(key, `must contain ${placeholder}`);
			}
		}
		return value;
	}

	private at(key: string): string {
		return this.path === "" ? key : `${this.path}.${key}`;
	}

	private report(key: string, message: string, index?: number): void {
		const path =
			index === undefined ? this.at(key) : `${this.at(key)}[${index}]`;
		this.faults.push({ path, message });
	}
}
