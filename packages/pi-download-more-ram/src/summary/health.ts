import type { HealthState } from "./contract.ts";

/** 初始状态：不冷却、不熔断、零失败。 */
export const IDLE_HEALTH: HealthState = {
	health: "idle",
	failures: 0,
	coolingUntil: 0,
};

/** 放行判定；冷却与熔断都只挡自动请求，用户手动 /compact 一律放行一次。 */
export type Gate = "allow" | "cooling_down" | "circuit_open";

/** 冷却到期就回到 idle，失败计数留到下一次成功才清零。 */
export function settle(state: HealthState, now: number): HealthState {
	if (state.health !== "cooling_down" || now < state.coolingUntil) return state;
	return { health: "idle", failures: state.failures, coolingUntil: 0 };
}

export function gate(state: HealthState, now: number, manual: boolean): Gate {
	const current = settle(state, now);
	if (current.health === "idle") return "allow";
	if (manual) return "allow";
	return current.health === "cooling_down" ? "cooling_down" : "circuit_open";
}

export function recordSuccess(_state: HealthState): HealthState {
	return { ...IDLE_HEALTH };
}

/**
 * 失败计数加 1：到阈值进熔断，否则进冷却。
 * 熔断下的手动探测失败不算新失败，状态与计数都不动。
 */
export function recordFailure(
	state: HealthState,
	now: number,
	maxConsecutiveFailures: number,
	cooldownMs: number,
): HealthState {
	if (state.health === "circuit_open") return state;
	const failures = state.failures + 1;
	return failures >= maxConsecutiveFailures
		? { health: "circuit_open", failures, coolingUntil: 0 }
		: { health: "cooling_down", failures, coolingUntil: now + cooldownMs };
}
