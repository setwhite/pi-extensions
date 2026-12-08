import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	effectiveWatermark,
	type PrewarmCoordinator,
} from "../compaction/index.ts";
import type { HealthState } from "../summary/index.ts";
import { readBranch } from "./branch.ts";
import type { HostRegistrar } from "./host.ts";
import { lineOf, usedTokens } from "./line.ts";
import { planPrewarm } from "./prewarm-plan.ts";
import type { Binding } from "./scope.ts";

interface Counts {
	ready: number;
	pending: number;
	failed: number;
	waiting: number;
	/** 第一条失败槽位的原因：比一个失败计数更能说明问题。 */
	reason?: string;
}

function countsFor(keys: readonly string[], warm: PrewarmCoordinator): Counts {
	const counts: Counts = { ready: 0, pending: 0, failed: 0, waiting: 0 };
	for (const key of keys) {
		const state = warm.state(key);
		if (state === "ready") counts.ready += 1;
		else if (state === "pending") counts.pending += 1;
		else if (state === "failed") {
			counts.failed += 1;
			counts.reason ??= warm.reason(key);
		} else counts.waiting += 1;
	}
	return counts;
}

/** 一条健康状态行：状态、失败数、剩余冷却与最近一次原因。 */
function healthLine(label: string, health: HealthState, now: number): string {
	const parts = [`${health.health} after ${health.failures} failure(s)`];
	if (health.health === "cooling_down") {
		const left = Math.max(0, Math.ceil((health.coolingUntil - now) / 1000));
		parts.push(`retry in ${left}s`);
	}
	if (health.lastError !== undefined) {
		parts.push(`last error: ${health.lastError}`);
	}
	return `${label}: ${parts.join(", ")}`;
}

/** 状态行一行一件事：配置错误的多行正文先压成一行。 */
function inline(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/** 四段状态：水位、预热产物、两侧健康。只读，不写任何 entry。 */
async function statusText(
	binding: Binding,
	ctx: ExtensionContext,
): Promise<string> {
	const scope = binding.scope;
	if (scope === undefined) {
		const config = inline(binding.configError ?? "no active session");
		return [
			`watermark: unavailable (config: ${config})`,
			"prewarm: unavailable",
			"prewarm circuit: unavailable",
			"circuit: unavailable",
		].join("\n");
	}
	const line = lineOf(binding, ctx);
	const { contextWindow: window } = line;
	const plan = await planPrewarm(
		scope.config,
		scope.agentDir,
		scope.sessionId,
		readBranch(ctx.sessionManager.getBranch(), {
			archiveNotice: scope.config.guidance.archiveNotice,
		}),
	);
	const keys = [
		...plan.chunks.map((task) => task.key),
		...plan.tools.map((task) => task.key),
		...(plan.reduceKey === undefined ? [] : [plan.reduceKey]),
	];
	const counts = countsFor(keys, scope.warm);
	const used = usedTokens(ctx, line);
	const shown = used.estimated
		? `${used.tokens} (estimated)`
		: `${used.tokens}`;
	const reason =
		counts.reason === undefined ? "" : ` (last error: ${counts.reason})`;
	return [
		`watermark: ${effectiveWatermark(scope.config, window)} (window ${window}, used ${shown})`,
		`prewarm: ${counts.ready} ready, ${counts.pending} pending, ${counts.failed} failed, ${counts.waiting} not started${reason}`,
		healthLine("prewarm circuit", scope.warmSummarizer.health(), scope.now()),
		healthLine("circuit", scope.summarizer.health(), scope.now()),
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
