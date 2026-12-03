import { homedir } from "node:os";
import { join, resolve } from "node:path";

export function resolveCwd(raw: string | undefined): string {
	if (raw === undefined) {
		return process.cwd();
	}
	const expanded =
		raw === "~" || raw.startsWith("~/") || raw.startsWith("~\\")
			? join(homedir(), raw.slice(1))
			: raw;
	return resolve(process.cwd(), expanded);
}

export function promptText(
	objective: string,
	context: string | undefined,
): string {
	const body = ["# Objective", objective.trim()];
	if (context !== undefined && context.trim() !== "") {
		body.push("", "# Context", context.trim());
	}
	return `${body.join("\n")}\n`;
}
