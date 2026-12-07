import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Complete, CompletionRequest } from "../summary/index.ts";
import type { ModelUsage } from "./host.ts";
import { textOf } from "./text.ts";

type Registry = ExtensionContext["modelRegistry"];
type ChatModel = NonNullable<ReturnType<Registry["find"]>>;

export interface ModelReply {
	text: string;
	provider: string;
	model: string;
	usage: ModelUsage;
}

/** 后台模型调用：注入后测试不碰 modelRegistry，生产走 askViaRegistry。 */
export type AskModel = (
	ctx: ExtensionContext,
	ref: string,
	prompt: string,
	signal: AbortSignal,
) => Promise<ModelReply>;

/** `provider/modelId` 直接找；只有 modelId 时在可用模型里按 id 唯一匹配。 */
function resolve(
	registry: Registry,
	ref: string,
): { model: ChatModel; provider: string; modelId: string } {
	const cut = ref.indexOf("/");
	if (cut > 0) {
		const provider = ref.slice(0, cut);
		const modelId = ref.slice(cut + 1);
		const found = registry.find(provider, modelId);
		if (found === undefined) throw new Error(`unknown model: ${ref}`);
		return { model: found, provider, modelId };
	}
	const found = registry.getAvailable().find((model) => model.id === ref);
	if (found === undefined) {
		throw new Error(`unknown model: ${ref} (write provider/modelId)`);
	}
	return { model: found, provider: found.provider, modelId: found.id };
}

/** 摘要请求只带 messages：没有系统提示词，也没有工具声明。 */
export const askViaRegistry: AskModel = async (ctx, ref, prompt, signal) => {
	const { model, provider, modelId } = resolve(ctx.modelRegistry, ref);
	const reply = await ctx.modelRegistry.complete(
		model,
		{ messages: [{ role: "user", content: prompt, timestamp: Date.now() }] },
		{ signal },
	);
	return {
		text: textOf(reply.content),
		provider,
		model: modelId,
		usage: reply.usage,
	};
};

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
	capture(): UsageCapture;
}

export function createModelBridge(
	ask: AskModel,
	ctx: ExtensionContext,
): ModelBridge {
	const call = (request: CompletionRequest): Promise<ModelReply> =>
		ask(ctx, request.model, request.prompt, request.signal);
	return {
		complete: async (request) => (await call(request)).text,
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
