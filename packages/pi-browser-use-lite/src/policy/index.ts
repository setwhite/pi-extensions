/**
 * 策略插点：授权开关。
 * 状态只在内存，随会话结束清回未授权；判定不做 IO，也没有定时器。
 */

import type { ResolvedConfig } from "../config/index.ts";

/** 一次拒绝。字段形状与工具结果的 `details.error` 一致。 */
export interface PolicyDenial {
	class: "locked";
	message: string;
	hint: string;
}

const NOT_AUTHORIZED: PolicyDenial = {
	class: "locked",
	message: "browser control is locked",
	hint: "Run /chrome authorize on",
};

// /reload 会重新加载模块，进程内的授权表必须跨模块实例共享。
const key = Symbol.for("pi-browser-use-lite.sessionGrants");
type Grant = { authorized: boolean; active: boolean };
const shared = globalThis as typeof globalThis & { [key]?: Map<string, Grant> };
shared[key] ??= new Map<string, Grant>();
const grants = shared[key];

/** 会话内的授权状态。 */
export interface SessionPolicy {
	readonly authorized: boolean;
	startSession(id: string): void;
	/** 授权开关。只在内存，不落盘。 */
	authorize(on: boolean): void;
	/** 只在 reload 时保留同一会话的选择。 */
	endSession(reload?: boolean): void;
	/** 插点：一次工具调用先过这里。放行返回 undefined，拒绝返回原因。 */
	check(): PolicyDenial | undefined;
}

/** 造一份会话策略。`authorizeOnStart` 为真时开局即授权。 */
export function createSessionPolicy(
	settings: ResolvedConfig["policy"],
): SessionPolicy {
	let sessionId: string | undefined;
	let grant: Grant = { authorized: settings.authorizeOnStart, active: false };
	return {
		get authorized() {
			return grant.authorized;
		},
		startSession(id) {
			sessionId = id;
			const authorized =
				grants.get(id)?.authorized ??
				(settings.authorizeOnStart ||
					[...grants.values()].some(
						(other) => other.active && other.authorized,
					));
			grant = { authorized, active: true };
			grants.set(id, grant);
		},
		authorize(on) {
			grant.authorized = on;
		},
		endSession(reload = false) {
			grant.active = false;
			if (!reload && sessionId !== undefined) grants.delete(sessionId);
			sessionId = undefined;
			grant = { authorized: false, active: false };
		},
		check() {
			return grant.authorized ? undefined : NOT_AUTHORIZED;
		},
	};
}
