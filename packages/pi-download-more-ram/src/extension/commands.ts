import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	effectiveWatermark,
	type PrewarmCoordinator,
	type PrewarmTask,
} from "../compaction/index.ts";
import { readBranch } from "./branch.ts";
import type { HostRegistrar } from "./host.ts";
import { prewarmTasks } from "./prewarm-plan.ts";
import type { Binding } from "./scope.ts";

function countsFor(
	tasks: readonly PrewarmTask[],
	warm: PrewarmCoordinator,
): { ready: number; pending: number; failed: number; waiting: number } {
	const counts = { ready: 0, pending: 0, failed: 0, waiting: 0 };
	for (const task of tasks) {
		const state = warm.state(task.key);
		if (state === "ready") counts.ready += 1;
		else if (state === "pending") counts.pending += 1;
		else if (state === "failed") counts.failed += 1;
		else counts.waiting += 1;
	}
	return counts;
}

/** 三段状态：水位、预热、熔断。只读，不写任何 entry。 */
export async function statusText(
	binding: Binding,
	ctx: ExtensionContext,
): Promise<string> {
	const scope = binding.scope;
	if (scope === undefined) {
		return [
			"watermark: unavailable",
			"prewarm: unavailable",
			"circuit: unavailable",
			`config: ${binding.configError ?? "no active session"}`,
		].join("\n");
	}
	const usage = ctx.getContextUsage();
	const window =
		usage?.contextWindow ??
		scope.config.watermark.tokens +
			scope.config.watermark.smallWindowReserveTokens;
	const tasks = await prewarmTasks(
		scope.config,
		scope.agentDir,
		scope.sessionId,
		readBranch(ctx.sessionManager.getBranch()),
	);
	const counts = countsFor(tasks, scope.warm);
	const health = scope.summarizer.health();
	return [
		`watermark: ${effectiveWatermark(scope.config, window)} (window ${window}, used ${usage?.tokens ?? "unknown"})`,
		`prewarm: ${counts.ready} ready, ${counts.pending} pending, ${counts.failed} failed, ${counts.waiting} not started`,
		`circuit: ${health.health} after ${health.failures} failure(s)`,
	].join("\n");
}

/** 只有 /ram-status 一个命令：无参数看状态，带参数把文本当 focus 手动压缩。 */
export function registerCommands(host: HostRegistrar, binding: Binding): void {
	host.registerCommand("ram-status", {
		description:
			"Show watermark, prewarm and circuit state; a focus text starts a manual compaction",
		handler: async (args, ctx) => {
			const focus = args.trim();
			if (focus !== "") {
				ctx.compact({ customInstructions: focus });
				return;
			}
			ctx.ui.notify(await statusText(binding, ctx), "info");
		},
	});
}
