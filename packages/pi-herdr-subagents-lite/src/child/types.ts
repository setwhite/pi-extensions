/** 只声明子侧用到的扩展面：不把整个 pi 运行时拖进子入口。 */
export interface ChildContext {
	ui: { notify(message: string, type?: "info" | "warning" | "error"): void };
}

export interface ChildTurnEndEvent {
	/** pi 原生回合结论；缺省时退回 stopReason 判定。 */
	outcome?: "completed" | "aborted" | "error";
	message: unknown;
}

export interface ChildRegistrar {
	on(
		event: "turn_end",
		handler: (event: ChildTurnEndEvent, ctx: ChildContext) => unknown,
	): void;
	registerTool(tool: { name: string }): void;
}
