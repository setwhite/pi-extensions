export function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function firstLine(text: string): string {
	return (text.split(/\r?\n/, 1)[0] ?? "").trim();
}

export function slash(path: string): string {
	return path.replaceAll("\\", "/");
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
