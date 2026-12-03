/** 模型面与投递面共享的 run 状态：状态机怎么迁移留在 run/rules.ts。 */
export type RunStatus =
	| "starting"
	| "running"
	| "interrupting"
	| "needs_input"
	| "done"
	| "failed"
	| "cancelled";
