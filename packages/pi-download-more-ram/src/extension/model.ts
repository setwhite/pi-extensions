import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { ThinkingLevel } from "../config/index.ts";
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

/**
 * 后台模型调用：注入后测试不碰 modelRegistry，生产走 askViaRegistry。
 * reasoning 是已经在模型上生效的思考级别；off 与不配置在这里都已经收敛成 undefined。
 * routingId 由会话壳算一次，整会话稳定。
 */
export type AskModel = (
	ctx: ExtensionContext,
	ref: string,
	prompt: string,
	signal: AbortSignal,
	routingId: string,
	reasoning?: ThinkingLevel,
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

/**
 * 摘要请求只带 messages：没有系统提示词，也没有工具声明。
 * 走 streamSimple 而不是 complete，因为思考级别只在 provider 中立的
 * SimpleStreamOptions.reasoning 上；complete 的第三参是 API 专用选项，会丢掉它。
 * options 必带 sessionId 与 cacheRetention: "none"：前者是 opencode-go 路由头的唯一来源，
 * 后者让一次性摘要不写 prompt cache。headers 一律不传，鉴权与路由头由宿主合并。
 */
export const askViaRegistry: AskModel = async (
	ctx,
	ref,
	prompt,
	signal,
	routingId,
	reasoning,
) => {
	const { model, provider, modelId } = resolve(ctx.modelRegistry, ref);
	const level = model.reasoning === true ? reasoning : undefined;
	const reply = await ctx.modelRegistry
		.streamSimple(
			model,
			{ messages: [{ role: "user", content: prompt, timestamp: Date.now() }] },
			{
				signal,
				sessionId: routingId,
				cacheRetention: "none",
				...(level === undefined ? {} : { reasoning: level }),
			},
		)
		.result();
	// 流把 provider 错误写成 stopReason，不抛：不转成异常就会当成一条空摘要。
	// length 也算失败：预算耗在思考上时 text 为空，写成摘要会替换掉整段历史。
	const stop = reply.stopReason;
	if (stop === "error" || stop === "aborted" || stop === "length") {
		throw new Error(reply.errorMessage ?? `background model ${ref} ${stop}`);
	}
	return {
		text: textOf(reply.content),
		provider,
		model: modelId,
		usage: reply.usage,
	};
};
