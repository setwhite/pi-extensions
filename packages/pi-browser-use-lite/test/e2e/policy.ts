import type { ResolvedConfig } from "../../src/config/index.ts";
import { plan } from "../../src/tools/browser/steps.ts";

// Real lookups took 5 to 18 calls. Running out counts as a failure.
export const MAX_CALLS = 18;
export const MAX_TURNS = 19;
export const TASK_TIMEOUT_MS = 180_000;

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
					if (!step.value.startsWith(url)) return "Stay on the supplied site";
					break;
				// Reading by script is common in real sessions. Acting by script
				// would bypass the controls under test.
				case "wait":
				case "eval":
					if (/fetch|XMLHttp|\.click\(|submit|dispatchEvent/.test(step.value))
						return "Scripts may only read the page";
					break;
				case "type":
				case "key": {
					const key = step.op === "type" ? step.key : step.value;
					if (
						key &&
						![
							"Enter",
							"Tab",
							"Backspace",
							"Escape",
							"Ctrl+A",
							"ArrowUp",
							"ArrowDown",
							"End",
							"PageDown",
						].includes(key)
					)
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
				case "close":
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
