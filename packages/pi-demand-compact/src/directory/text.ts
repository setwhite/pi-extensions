export const WORKING_STATE = "## Working state";

export function isWorkingStateLine(line: string): boolean {
	return /^##\s+Working state\b/i.test(line.trim());
}

export function firstLine(text: string): string {
	return (text.split(/\r?\n/, 1)[0] ?? "").trim();
}

export function truncate(text: string, max: number): string {
	const points = Array.from(text);
	return points.length <= max ? text : points.slice(0, max).join("");
}

export function chars(text: string): number {
	return Array.from(text).length;
}

export function slash(path: string): string {
	return path.replaceAll("\\", "/");
}

export function pad(number: number): string {
	return String(number).padStart(3, "0");
}
