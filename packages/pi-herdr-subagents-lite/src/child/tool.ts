import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { GuidanceFace } from "../config/index.ts";
import type { ChildQuestion } from "../protocol/index.ts";

export interface RequestInputParameters {
	questions: ChildQuestion[];
}

export const inputParameters = Type.Unsafe<RequestInputParameters>({
	type: "object",
	additionalProperties: false,
	properties: {
		questions: {
			type: "array",
			minItems: 1,
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					question: { type: "string", minLength: 1 },
					context: { type: "string" },
					options: {
						type: "array",
						items: { type: "string", minLength: 1 },
						description: "Put the recommended option first.",
					},
				},
				required: ["question"],
			},
		},
	},
	required: ["questions"],
});

export const REQUEST_INPUT_TOOL = "request_input";

export type RequestInputTool = ToolDefinition<typeof inputParameters>;

export interface RequestInputDeps {
	runDir: string;
	/** 父侧配置里的 guidance.request_input；缺省用内置文案。 */
	guidance?: GuidanceFace;
}

// 并行的两次提问共用一次加载：pi 的加载器对并发 import() 会交出还没就绪的模块。
let protocol: Promise<typeof import("../protocol/index.ts")> | undefined;
const loadProtocol = () => {
	protocol ??= import("../protocol/index.ts");
	return protocol;
};

const DEFAULT_DESCRIPTION =
	"Send questions to the parent agent. Answers arrive as messages.";

const DEFAULT_GUIDELINES = [
	"tool-name: Ask independent questions together. Do not ask in prose.",
];

/** 子代理唯一的人工出口：问题落盘后结束回合，由主代理合并成一次 ask。 */
export function createRequestInputTool({ runDir, guidance }: RequestInputDeps) {
	return {
		name: REQUEST_INPUT_TOOL,
		label: "Request Input",
		description: guidance?.description ?? DEFAULT_DESCRIPTION,
		promptSnippet: guidance?.promptSnippet ?? "",
		promptGuidelines: (guidance?.promptGuidelines ?? DEFAULT_GUIDELINES).map(
			(line) => line.replaceAll("tool-name", REQUEST_INPUT_TOOL),
		),
		parameters: inputParameters,
		async execute(_toolCallId: string, params: RequestInputParameters) {
			const { writeChildResult } = await loadProtocol();
			const seq = await writeChildResult(runDir, {
				state: "needs_input",
				questions: params.questions,
			});
			return {
				content: [
					{
						type: "text" as const,
						text: `recorded (seq ${seq}). End the turn.`,
					},
				],
				details: { seq },
				isError: false,
			};
		},
	};
}
