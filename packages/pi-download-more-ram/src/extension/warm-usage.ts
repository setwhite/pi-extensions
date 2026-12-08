import type { Complete } from "../summary/index.ts";
import type { ModelBridge } from "./bridge.ts";
import type { HostRegistrar } from "./host.ts";

/**
 * 预热专用 complete：每发一次模型调用就记一条用量。
 * 缓存命中的槽位根本不发请求，所以复用路径天然不重复记账。
 */
export function recordingComplete(
	bridge: ModelBridge,
	host: HostRegistrar,
): Complete {
	return async (request) => {
		const reply = await bridge.call(request);
		host.appendUsage({
			kind: "pi-download-more-ram",
			provider: reply.provider,
			model: reply.model,
			usage: reply.usage,
			note: "prewarm",
		});
		return reply.text;
	};
}
