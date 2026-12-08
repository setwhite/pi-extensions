import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { SummaryRecord } from "../summary/index.ts";
import { compact } from "./before-compact.ts";
import { handleBeforeSettle } from "./before-settle.ts";
import { readBranch } from "./branch.ts";
import { buildReduceTask } from "./cache-key.ts";
import type { HostRegistrar } from "./host.ts";
import { planPrewarm } from "./prewarm-plan.ts";
import { type Binding, invalidate, openScope, stale } from "./scope.ts";

/** fire-and-forget：并发预热全部封存块与热区大工具，全块就绪后立刻自动预热无 focus Reduce。 */
function schedulePrewarm(
	binding: Binding,
	ctx: ExtensionContext,
	nextSeq: () => number,
	currentSeq: () => number,
): void {
	const scope = binding.scope;
	if (scope === undefined || !scope.config.prewarm.enabled) return;
	const generation = binding.generation;
	const seq = nextSeq();
	const registered = (async () => {
		const branch = readBranch(ctx.sessionManager.getBranch(), {
			archiveNotice: scope.config.guidance.archiveNotice,
		});
		const plan = await planPrewarm(
			scope.config,
			scope.agentDir,
			scope.sessionId,
			branch,
		);
		if (stale(binding, generation)) return undefined;
		for (const task of plan.chunks) scope.warm.request(task);
		for (const task of plan.tools) scope.warm.request(task);
		return plan;
	})().catch(() => undefined);
	scope.planning = Promise.all([scope.planning, registered]).then(
		() => undefined,
		() => undefined,
	);
	void (async () => {
		const plan = await registered;
		if (plan === undefined || plan.reduceKey === undefined) return;
		const settled = await Promise.all(
			plan.chunks.map((task) => scope.warm.waitFor(task.key, scope.signal)),
		);
		if (stale(binding, generation) || seq !== currentSeq()) return;
		const records: SummaryRecord[] = [];
		for (const record of settled) {
			if (record === undefined) return;
			records.push(record);
		}
		const reduceTask = buildReduceTask(
			scope.agentDir,
			scope.sessionId,
			plan.reduceKey,
			plan.chunkKeys,
			records,
			plan.previousSummary,
		);
		scope.warm.request(reduceTask);
	})().catch(() => undefined);
}

/** 事件接线：唯一允许调宿主事件面的地方。 */
export function registerEvents(host: HostRegistrar, binding: Binding): void {
	let prewarmSeq = 0;
	const nextSeq = () => {
		prewarmSeq += 1;
		return prewarmSeq;
	};
	const currentSeq = () => prewarmSeq;

	host.on("session_start", (_event, ctx) => {
		openScope(binding, ctx);
	});
	host.on("turn_end", (_event, ctx) => {
		schedulePrewarm(binding, ctx, nextSeq, currentSeq);
	});
	host.on("agent_before_settle", async (_event, ctx) =>
		handleBeforeSettle(binding, ctx),
	);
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
