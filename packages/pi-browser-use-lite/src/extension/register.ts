import type {
	ExtensionAPI,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { SessionPolicy } from "../policy/index.ts";
import type { Executors } from "../tools/exec/index.ts";
import type { SurfaceTool } from "../tools/index.ts";
import { errorResult } from "../tools/result.ts";
import { sessionKeyOf } from "./session.ts";

/**
 * 授权状态决定工具是否可见。off 时把本包的工具摘出活动集，
 * 模型工具表、codemode 描述与 `ALL_TOOLS` 一起消失；on 时挂回去。
 */
export function syncToolVisibility(
	pi: ExtensionAPI,
	policy: SessionPolicy,
	names: readonly string[],
): void {
	const active = new Set(pi.getActiveTools());
	for (const name of names) {
		if (policy.authorized) active.add(name);
		else active.delete(name);
	}
	pi.setActiveTools([...active]);
}

/**
 * 工具定义补上执行器。
 * 策略拒绝走结果而不是抛出：SDK 会把抛出的错误换成 details 为 {} 的结果，SPEC-0001 要的 details.error 就丢了。
 */
export function registerable(
	tool: SurfaceTool,
	policy: SessionPolicy,
	executors: Executors,
): ToolDefinition {
	return {
		...tool,
		execute: async (_toolCallId, params, signal, _onUpdate, ctx) => {
			const denial = policy.check();
			if (denial) return errorResult(denial);
			return await executors.execute(
				tool.id,
				params,
				sessionKeyOf(ctx),
				signal,
			);
		},
	};
}
