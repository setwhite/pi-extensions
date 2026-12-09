export type Raw = Record<string, unknown>;

export function readGroup(value: unknown, path: string, errors: string[]): Raw {
	if (value === undefined) return {};
	if (!isRecord(value)) {
		errors.push(`${path}: expected object, got ${describe(value)}`);
		return {};
	}
	return value;
}

export function readString(
	value: unknown,
	path: string,
	errors: string[],
): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string") {
		errors.push(`${path}: expected string, got ${describe(value)}`);
		return undefined;
	}
	return value;
}

export function readBoolean(
	value: unknown,
	path: string,
	errors: string[],
): boolean | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "boolean") {
		errors.push(`${path}: expected boolean, got ${describe(value)}`);
		return undefined;
	}
	return value;
}

export function readNumber(
	value: unknown,
	path: string,
	errors: string[],
): number | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "number" || !Number.isFinite(value)) {
		errors.push(`${path}: expected number, got ${describe(value)}`);
		return undefined;
	}
	return value;
}

export function readInteger(
	value: unknown,
	path: string,
	errors: string[],
	options: { min: number },
): number | undefined {
	const number = readNumber(value, path, errors);
	if (number === undefined) return undefined;
	if (!Number.isInteger(number) || number < options.min) {
		errors.push(`${path}: expected integer >= ${options.min}, got ${number}`);
		return undefined;
	}
	return number;
}

export function readStringArray(
	value: unknown,
	path: string,
	errors: string[],
): string[] | undefined {
	if (value === undefined) return undefined;
	if (!Array.isArray(value)) {
		errors.push(`${path}: expected array, got ${describe(value)}`);
		return undefined;
	}
	const items: string[] = [];
	for (const [index, item] of value.entries()) {
		if (typeof item !== "string") {
			errors.push(`${path}[${index}]: expected string, got ${describe(item)}`);
			continue;
		}
		items.push(item);
	}
	return items;
}

export function checkKeys(
	input: Raw,
	path: string,
	allowed: readonly string[],
	errors: string[],
): void {
	const prefix = path === "" ? "" : `${path}.`;
	for (const key of Object.keys(input)) {
		if (!allowed.includes(key)) errors.push(`${prefix}${key}: unknown key`);
	}
}

export function isRecord(value: unknown): value is Raw {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function describe(value: unknown): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	return typeof value;
}
