import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { compact } from "./before-compact.ts";
import { settle } from "./before-settle.ts";
import { readBranch } from "./branch.ts";
import type { HostRegistrar } from "./host.ts";
import { prewarmTasks } from "./prewarm-plan.ts";
import { type Binding, invalidate, openScope, stale } from "./scope.ts";

/** fire-and-forget：不 await、不返回 promise，主回合不会为预热等待。 */
function schedulePrewarm(binding: Binding, ctx: ExtensionContext): void {
	const scope = binding.scope;
	if (scope === undefined || !scope.config.prewarm.enabled) return;
	const generation = binding.generation;
	void (async () => {
		const tasks = await prewarmTasks(
			scope.config,
			scope.agentDir,
			scope.sessionId,
			readBranch(ctx.sessionManager.getBranch()),
		);
		if (stale(binding, generation)) return;
		for (const task of tasks) scope.warm.request(task);
	})().catch(() => undefined);
}

/** 事件接线：唯一允许调宿主事件面的地方。 */
export function registerEvents(host: HostRegistrar, binding: Binding): void {
	host.on("session_start", (_event, ctx) => {
		openScope(binding, ctx);
	});
	host.on("turn_end", (_event, ctx) => {
		schedulePrewarm(binding, ctx);
	});
	host.on("agent_before_settle", async (_event, ctx) => settle(binding, ctx));
	host.on("session_before_compact", async (event, ctx) =>
		compact(binding, ctx, event),
	);
	host.on("session_before_switch", () => {
		invalidate(binding);
	});
	host.on("session_before_fork", () => {
		invalidate(binding);
	});
	host.on("session_shutdown", () => {
		invalidate(binding);
	});
}
