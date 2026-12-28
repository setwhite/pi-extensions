import type { ResolvedConfig } from "../../src/config/index.ts";
import { isTravel, plan } from "../../src/tools/browser/steps.ts";
import { allowedPage, type PublicTask } from "./public.ts";

// Real lookups took 5 to 18 calls. Running out counts as a failure.
export const MAX_CALLS = 18;
export const MAX_TURNS = 19;
export const TASK_TIMEOUT_MS = 180_000;

// Use the production parser. A prohibited step anywhere blocks the whole batch.
export function denial(
	name: string,
	input: unknown,
	url: string | PublicTask,
	tools: ResolvedConfig["tools"],
): string | undefined {
	if (name !== "browser") return "Only browser is available";
	try {
		for (const [i, step] of plan(input, tools).entries()) {
			if (typeof url !== "string") {
				switch (step.op) {
					case "open":
					case "go":
						if (i || !allowedPage(url, step.value))
							return "Start a batch with one public task page URL only. No API or download URLs.";
						break;
					case "click":
						if (i || !url.links.includes(step.value))
							return "Only PyPI file list and wheel details tabs by name. Otherwise use go with the public page URL.";
						break;
					case "wait":
						if (step.kind === "expression") return "No scripts on public sites";
						break;
					case "read":
					case "text":
					case "scroll":
						break;
					default:
						return "Public pages are read-only: open, go, read, text, scroll, wait.";
				}
				continue;
			}
			switch (step.op) {
				case "open":
				case "go":
					if (step.op === "go" && isTravel(step.value)) break;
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
						!/^(enter|tab|backspace|delete|escape|ctrl\+a|arrow(up|down)|end|pagedown)$/i.test(
							key,
						)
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
				case "dialog":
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
