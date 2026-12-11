import type {
	CompactionEntry,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { inheritSummary } from "../directory/index.ts";
import { estimateTokens } from "../pages/index.ts";
import { type CompactionPlan, planCompaction } from "../plan/index.ts";
import type { PreparedCompaction } from "../prewarm/index.ts";
import { isOurs, latestCompaction } from "./details.ts";
import { estimatePointerTokens } from "./offload.ts";
import type { BranchView } from "./types.ts";

export type Preflight =
	| { readonly kind: "skip" }
	| { readonly kind: "cancel" }
	| {
			readonly kind: "ready";
			readonly previous: CompactionEntry | undefined;
			readonly ours: boolean;
			readonly summary: string;
			readonly plan: CompactionPlan;
	  };

export type PreflightInput = {
	readonly config: Config;
	readonly branch: readonly SessionEntry[];
	readonly view: BranchView;
	readonly artifact: PreparedCompaction;
	readonly contextWindow: number;
	readonly usageTokens: number | null;
	readonly manual?: boolean;
	readonly allowOffload?: boolean;
};

/**
 * 可用产物之后的准入判定：摘要继承、切点、切点存在性、覆盖上限。
 * skip 计一轮跳过，cancel 是没到线的正常放行，由调用方各自收尾。
 */
export function preflight(input: PreflightInput): Preflight {
	const { artifact, branch, config, view } = input;
	const previous = latestCompaction(branch);
	const ours = isOurs(previous);
	const summary =
		artifact.summary ??
		inheritSummary(
			previous === undefined ? undefined : { summary: previous.summary, ours },
			artifact.groups,
			config.prompt,
		);
	const samplePath = artifact.pages.at(-1)?.path;
	const result = planCompaction({
		config,
		entries: view.entries,
		contextWindow: input.contextWindow,
		usageTokens: input.usageTokens,
		summaryTokens: estimateTokens(summary),
		...(samplePath === undefined || input.allowOffload === false
			? {}
			: { pointerTokens: estimatePointerTokens(config, samplePath) }),
		...(input.manual === undefined ? {} : { manual: input.manual }),
		...(input.allowOffload === undefined
			? {}
			: { allowOffload: input.allowOffload }),
	});
	if (result.kind !== "plan") {
		return result.kind === "skip" ? { kind: "skip" } : { kind: "cancel" };
	}
	const { plan } = result;
	// byId 与 entries 同源，firstKept 必存在；guard 只为类型收窄。
	const firstKept = view.byId.get(plan.firstKeptEntryId);
	if (
		artifact.coveredTo !== undefined &&
		firstKept !== undefined &&
		firstKept.rawIndex > artifact.coveredTo
	) {
		return { kind: "skip" };
	}
	return { kind: "ready", previous, ours, summary, plan };
}
