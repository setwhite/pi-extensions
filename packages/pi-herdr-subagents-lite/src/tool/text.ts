import type { Config } from "../config/index.ts";

const DEFAULT_DESCRIPTION =
	"Run pi subagents in herdr panes. Results arrive as messages.";

const DEFAULT_GUIDELINES = [
	"tool-name: After spawn, do not wait or poll.",
	"tool-name: Delegate long, noisy, or parallel work. Keep quick checks local.",
	"tool-name: On needs_input, reply with steer. Ask the user first if it is their decision.",
];

const DEFAULT_SPAWN_NOTE = "Do not duplicate; do other work or end the turn.";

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
