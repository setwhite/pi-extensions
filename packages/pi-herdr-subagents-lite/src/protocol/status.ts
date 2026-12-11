/** 模型面与投递面共享的 run 状态：状态机怎么迁移留在 run/rules.ts。 */
export const RUN_STATUSES = [
	"starting",
	"running",
	"interrupting",
	"needs_input",
	"done",
	"failed",
	"cancelled",
] as const;

export type RunStatus = (typeof RUN_STATUSES)[number];
