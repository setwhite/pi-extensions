import type { Fault, Raw } from "./types.ts";

/** 单个对象分组的字段读取：类型错、越界、未知字段与模板缺占位符都记进 faults。 */
export class Reader {
	private readonly path: string;
	private readonly raw: Raw;
	private readonly faults: Fault[];

	constructor(path: string, raw: Raw, faults: Fault[]) {
		this.path = path;
		this.raw = raw;
		this.faults = faults;
	}

	unknown(accepted: readonly string[]): void {
		const allowed = new Set(accepted);
		for (const key of Object.keys(this.raw)) {
			if (!allowed.has(key)) this.report(key, "unknown field");
		}
	}

	group(key: string): Reader {
		const value = this.raw[key];
		if (value === undefined) return new Reader(this.at(key), {}, this.faults);
		if (!isRecord(value)) {
			this.report(key, `expected an object, got ${describe(value)}`);
			return new Reader(this.at(key), {}, this.faults);
		}
		return new Reader(this.at(key), value, this.faults);
	}

	integer(key: string, fallback: number, min: number): number {
		const value = this.raw[key];
		if (value === undefined) return fallback;
		if (typeof value !== "number" || !Number.isInteger(value)) {
			this.report(key, "expected an integer");
			return fallback;
		}
		if (value < min) {
			this.report(
				key,
				min === 0
					? "expected a non-negative integer"
					: `expected an integer >= ${min}`,
			);
			return fallback;
		}
		return value;
	}

	ratio(key: string, fallback: number, min: number, max: number): number {
		const value = this.raw[key];
		if (value === undefined) return fallback;
		if (typeof value !== "number" || !Number.isFinite(value)) {
			this.report(key, "expected a number");
			return fallback;
		}
		if (value < min || value > max) {
			this.report(key, `expected a number between ${min} and ${max}`);
			return fallback;
		}
		return value;
	}

	stringList(key: string, fallback: readonly string[]): string[] {
		const value = this.raw[key];
		if (value === undefined) return [...fallback];
		if (
			!Array.isArray(value) ||
			!value.every((item) => typeof item === "string" && item.trim() !== "")
		) {
			this.report(key, "expected an array of non-empty strings");
			return [...fallback];
		}
		return value.map((item) => item.trim());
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

	choice<T extends string>(key: string, allowed: readonly T[]): T | undefined {
		const value = this.raw[key];
		if (value === undefined) return undefined;
		if (
			typeof value === "string" &&
			(allowed as readonly string[]).includes(value)
		) {
			return value as T;
		}
		this.report(key, `expected ${listed(allowed)}`);
		return undefined;
	}

	template(
		key: string,
		fallback: string,
		placeholders: readonly string[],
	): string {
		const value = this.text(key, fallback);
		for (const placeholder of placeholders) {
			if (!value.includes(placeholder)) {
				this.report(key, `must contain ${placeholder}`);
			}
		}
		return value;
	}

	private at(key: string): string {
		return this.path === "" ? key : `${this.path}.${key}`;
	}

	private report(key: string, message: string): void {
		this.faults.push({ path: this.at(key), message });
	}
}

function listed(values: readonly string[]): string {
	const quoted = values.map((value) => JSON.stringify(value));
	if (quoted.length <= 1) return quoted[0] ?? "";
	return `${quoted.slice(0, -1).join(", ")} or ${quoted.at(-1)}`;
}

export function isRecord(value: unknown): value is Raw {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function describe(value: unknown): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	return typeof value;
}
