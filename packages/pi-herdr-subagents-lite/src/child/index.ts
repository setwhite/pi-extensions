import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { GuidanceFace } from "../config/index.ts";
import { childFailure } from "./error.ts";
import { guidanceFromEnv } from "./guidance.ts";
import { createRequestInputTool } from "./tool.ts";
import type { ChildRegistrar, ChildTurnEndEvent } from "./types.ts";

export interface ChildOptions {
	runDir: string | undefined;
	/** 小于 1 说明不是子代理，什么都不注册。 */
	depth: number;
	/** 父侧配置里的 guidance.request_input；缺省从 PI_SUBAGENT_GUIDANCE 读。 */
	guidance?: GuidanceFace;
	/** 它自己派出的子代理还没完。没分到名额时不传。 */
	pending?: () => boolean;
}

export function textOf(message: unknown): string {
	const content = (message as { content?: unknown } | undefined)?.content;
	if (!Array.isArray(content)) {
		return "";
	}
	const parts: string[] = [];
	for (const block of content) {
		const record = block as { type?: unknown; text?: unknown };
		if (record.type === "text" && typeof record.text === "string") {
			parts.push(record.text);
		}
	}
	return parts.join("\n").trim();
}

function stopReasonOf(message: unknown): string | undefined {
	const value = (message as { stopReason?: unknown } | undefined)?.stopReason;
	return typeof value === "string" ? value : undefined;
}

function errorMessageOf(message: unknown): string | undefined {
	const value = (message as { errorMessage?: unknown } | undefined)
		?.errorMessage;
	return typeof value === "string" ? value : undefined;
}

/** 子代理侧：只注册提问工具，并在每个回合结束落盘。 */
export function registerChild(pi: ChildRegistrar, options: ChildOptions): void {
	const { runDir, depth } = options;
	const guidance =
		options.guidance ?? guidanceFromEnv(process.env.PI_SUBAGENT_GUIDANCE);
	if (runDir === undefined || runDir === "" || depth < 1) {
		return;
	}
	pi.registerTool(createRequestInputTool({ runDir, guidance }));

	pi.on("turn_end", async (event: ChildTurnEndEvent, ctx) => {
		const { errorText, writeChildResult } = await import(
			"../protocol/index.ts"
		);
		try {
			const failure = childFailure(
				event.outcome,
				stopReasonOf(event.message),
				errorMessageOf(event.message),
			);
			// 孙代的结果会再叫醒它，出错的回合也一样，所以这一回合都不算数。
			const waiting = options.pending?.() === true;
			await writeChildResult(runDir, {
				state: waiting
					? "waiting"
					: failure === undefined
						? "turn_end"
						: "error",
				text: textOf(event.message),
				...(failure === undefined || waiting ? {} : failure),
			});
		} catch (error) {
			ctx.ui.notify(
				`subagent result not written: ${errorText(error)}`,
				"error",
			);
		}
	});
}

/** 独立子入口：根入口只在深度侧调用它，主侧代码不会跟着加载。 */
export function createChildExtension(options: ChildOptions): ExtensionFactory {
	return (pi) => registerChild(pi as unknown as ChildRegistrar, options);
}
