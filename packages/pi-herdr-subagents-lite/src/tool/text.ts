import type { Config } from "../config/index.ts";

const DEFAULT_DESCRIPTION =
	"Run subagents in isolated contexts. Results arrive as messages.";

const DEFAULT_GUIDELINES = [
	"tool-name: Delegate context-heavy exploration, long-running tasks, and independent work that can run in parallel. Keep small, focused checks local.",
	"tool-name: After spawn, do not wait or poll.",
	"tool-name: When one subagent needs another's result, spawn both now and link them with after. You hear from the last one, plus any failure or question.",
	"tool-name: On needs_input, reply with steer only for live questions. Ask the user first if it is their decision.",
];

const DEFAULT_SPAWN_NOTE =
	"Do not repeat the delegated work. Do other work or end the turn.";

/** tool-name 占位符在注册时换成实际工具名，改名后规则跟着改。 */
export function toolText(config: Config) {
	const guidance = config.guidance.subagent ?? {};
	return {
		description: guidance.description ?? DEFAULT_DESCRIPTION,
		promptSnippet: guidance.promptSnippet ?? "",
		promptGuidelines: (guidance.promptGuidelines ?? DEFAULT_GUIDELINES).map(
			(line) => line.replaceAll("tool-name", config.toolName),
		),
		spawnNote: guidance.spawnNote ?? DEFAULT_SPAWN_NOTE,
	};
}
