import type { ResolvedConfig } from "../../src/config/index.ts";
import { plan } from "../../src/tools/browser/steps.ts";

export const MAX_CALLS = 8;
export const MAX_TURNS = 9;
export const TASK_TIMEOUT_MS = 90_000;

// Use the production parser. A prohibited step anywhere blocks the whole batch.
export function denial(
	name: string,
	input: unknown,
	url: string,
	tools: ResolvedConfig["tools"],
): string | undefined {
	if (name !== "browser") return "Only browser is available";
	try {
		for (const step of plan(input, tools)) {
			switch (step.op) {
				case "open":
				case "go":
					if (step.value !== url) return "Open only the supplied test URL";
					break;
				case "wait":
					if (step.kind === "expression") return "No script execution";
					break;
				case "type":
				case "key": {
					const key = step.op === "type" ? step.key : step.value;
					if (key && !["Enter", "Tab", "Backspace", "Ctrl+A"].includes(key))
						return "Unsupported test shortcut";
					break;
				}
				case "read":
				case "text":
				case "inspect":
				case "changes":
				case "tabs":
				case "use":
				case "network":
				case "console":
				case "click":
				case "hover":
				case "scroll":
					break;
				default:
					return `Unavailable in the local browser test: ${step.op}`;
			}
		}
	} catch (error) {
		return String(error);
	}
	return undefined;
}
