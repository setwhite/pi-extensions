/** 工具面入口。扩展负责授权与会话生命周期，执行状态由工具自己维护。 */
import { browserTool } from "./browser/compact.ts";
import { createRefs } from "./browser/refs.ts";
import { type Outcome, runBrowser, type Session } from "./browser/run.ts";

export type { SessionTarget } from "./browser/run.ts";

/** 短引用在扩展实例内不复用；切换会话只清除待核实的动作。 */
export function createBrowser(
	deps: Pick<Session, "bridge" | "config" | "target">,
) {
	const refs = createRefs();
	let outcome: Outcome = {};
	return {
		definition: browserTool(deps.config.tools),
		startSession() {
			// 旧会话迟到的观察结果不能解除新会话的保护。
			outcome = {};
		},
		execute(
			params: unknown,
			call: Pick<Session, "sessionKey" | "signal" | "images">,
		) {
			return runBrowser({ ...deps, refs, outcome, ...call }, params);
		},
	};
}

/** 没有执行的调用。抛错会丢掉 details，所以按结果返回。 */
export function denied(error: {
	class: string;
	message: string;
	hint: string;
}) {
	const text = [
		`${error.class}: ${error.message}`,
		error.hint && `hint: ${error.hint}`,
	]
		.filter(Boolean)
		.join("\n");
	return {
		content: [{ type: "text" as const, text }],
		details: { error },
		isError: true,
	};
}
