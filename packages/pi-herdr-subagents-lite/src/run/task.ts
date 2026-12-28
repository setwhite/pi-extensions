import { homedir } from "node:os";
import { join, resolve } from "node:path";

export function resolveCwd(
	raw: string | undefined,
	base = process.cwd(),
): string {
	if (raw === undefined) {
		return base;
	}
	const expanded =
		raw === "~" || raw.startsWith("~/") || raw.startsWith("~\\")
			? join(homedir(), raw.slice(1))
			: raw;
	return resolve(base, expanded);
}

export function promptText(
	objective: string,
	context: string | undefined,
	results?: string,
): string {
	const body = ["# Objective", objective.trim()];
	if (context !== undefined && context.trim() !== "") {
		body.push("", "# Context", context.trim());
	}
	if (results !== undefined && results !== "") {
		body.push("", results);
	}
	return `${body.join("\n")}\n`;
}
