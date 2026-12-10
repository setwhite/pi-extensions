import type { Config } from "../config/index.ts";

const DEFAULT_DESCRIPTION =
	"Run pi subagents in herdr panes; results arrive later as messages.";

const DEFAULT_GUIDELINES = [
	"tool-name: spawn returns at once; do not wait, sleep, or poll.",
	"tool-name: split off long, noisy, or parallel work; keep quick reads and decisions here.",
	"tool-name: on needs_input, answer with steer; ask the user first when it is their call.",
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
