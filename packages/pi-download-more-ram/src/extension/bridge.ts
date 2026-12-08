import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { ModelThinkingLevel } from "../config/index.ts";
import type { Complete, CompletionRequest } from "../summary/index.ts";
import type { ModelUsage } from "./host.ts";
import type { AskModel, ModelReply } from "./model.ts";

/**
 * 一次摘要调用自己的用量采集：每次调用一个闭包，回复只落进自己的槽。
 * 并发预热无论在什么时候返回，都碰不到压缩这次调用的采集。
 */
export interface UsageCapture {
	complete: Complete;
	reply(): ModelReply | undefined;
}

/** 一次调用内多块请求的用量累加：token 与花费逐字段相加，provider 与 model 取最近一次。 */
function addUsage(first: ModelUsage, second: ModelUsage): ModelUsage {
	return {
		...second,
		input: first.input + second.input,
		output: first.output + second.output,
		cacheRead: first.cacheRead + second.cacheRead,
		cacheWrite: first.cacheWrite + second.cacheWrite,
		totalTokens: first.totalTokens + second.totalTokens,
		cost: {
			...second.cost,
			input: first.cost.input + second.cost.input,
			output: first.cost.output + second.cost.output,
			cacheRead: first.cost.cacheRead + second.cost.cacheRead,
			cacheWrite: first.cost.cacheWrite + second.cost.cacheWrite,
			total: first.cost.total + second.cost.total,
		},
	};
}

/** 模型桥：会话级共享的 complete 给预热用，压缩每次另开一份采集。 */
export interface ModelBridge {
	complete: Complete;
	/** 单次调用原样返回回复：预热要逐次记账，不能像 complete 那样把 usage 丢掉。 */
	call(request: CompletionRequest): Promise<ModelReply>;
	capture(): UsageCapture;
}

export function createModelBridge(
	ask: AskModel,
	ctx: ExtensionContext,
	level: ModelThinkingLevel | undefined,
	routingId: string,
): ModelBridge {
	// off 与不配置等价：pi 的 agent loop 也只在级别不是 off 时才发 reasoning。
	const reasoning = level === undefined || level === "off" ? undefined : level;
	const call = (request: CompletionRequest): Promise<ModelReply> =>
		ask(
			ctx,
			request.model,
			request.prompt,
			request.signal,
			routingId,
			reasoning,
		);
	return {
		complete: async (request) => (await call(request)).text,
		call,
		capture: () => {
			let last: ModelReply | undefined;
			let total: ModelUsage | undefined;
			return {
				complete: async (request) => {
					last = await call(request);
					total =
						total === undefined ? last.usage : addUsage(total, last.usage);
					return last.text;
				},
				reply: () =>
					last === undefined || total === undefined
						? undefined
						: { ...last, usage: total },
			};
		},
	};
}
