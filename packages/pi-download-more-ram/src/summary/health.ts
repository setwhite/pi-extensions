import type { HealthState } from "./contract.ts";

/** 初始状态：不冷却、不熔断、零失败。 */
export const IDLE_HEALTH: HealthState = {
	health: "idle",
	failures: 0,
	coolingUntil: 0,
};

/**
 * 放行判定。冷却与熔断只挡自动请求，用户手动 /compact 一律放行一次；
 * unconfigured 是这一侧压根没有总结器，手动也放不出来。
 */
export type Gate = "allow" | "unconfigured" | "cooling_down" | "circuit_open";

/** 冷却到期就回到 idle，失败计数与失败原因留到下一次成功才清零。 */
export function refreshHealth(state: HealthState, now: number): HealthState {
	if (state.health !== "cooling_down" || now < state.coolingUntil) return state;
	return { ...state, health: "idle", coolingUntil: 0 };
}

export function gate(state: HealthState, now: number, manual: boolean): Gate {
	const current = refreshHealth(state, now);
	if (current.health === "idle") return "allow";
	if (manual) return "allow";
	return current.health === "cooling_down" ? "cooling_down" : "circuit_open";
}

export function recordSuccess(_state: HealthState): HealthState {
	return { ...IDLE_HEALTH };
}

/**
 * 失败计数加 1：到阈值进熔断，否则进冷却，并记下原因。
 * 熔断下的手动探测失败不算新失败，状态、计数与原因都不动。
 */
export function recordFailure(
	state: HealthState,
	now: number,
	maxConsecutiveFailures: number,
	cooldownMs: number,
	error: string,
): HealthState {
	if (state.health === "circuit_open") return state;
	const failures = state.failures + 1;
	return failures >= maxConsecutiveFailures
		? { health: "circuit_open", failures, coolingUntil: 0, lastError: error }
		: {
				health: "cooling_down",
				failures,
				coolingUntil: now + cooldownMs,
				lastError: error,
			};
}
