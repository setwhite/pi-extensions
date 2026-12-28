import {
	type ExtensionAPI,
	getAgentDir,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { AskComponent } from "../component/index.ts";
import { loadConfig } from "../config/index.ts";
import { textComponent } from "../preview/index.ts";
import { type AskLimits, parseAskInput } from "../schema/index.ts";
import type { AskDetails, Outcome } from "../state/index.ts";
import {
	callLabels,
	expandedLines,
	resultLines,
	summarize,
} from "../view/index.ts";

const PLACEHOLDER = "tool-name";

function buildParameters(limits: AskLimits) {
	return Type.Object(
		{
			questions: Type.Array(
				Type.Object(
					{
						tabLabel: Type.Optional(Type.String()),
						question: Type.String(),
						multiSelect: Type.Optional(
							Type.Boolean({ description: "Omit for single-select." }),
						),
						options: Type.Array(
							Type.Object(
								{
									label: Type.String(),
									reason: Type.Optional(
										Type.String({
											description:
												"Why pick this. Omit when the label says it.",
										}),
									),
									preview: Type.Optional(
										Type.String({ description: "Markdown." }),
									),
								},
								{ additionalProperties: false },
							),
							{
								minItems: 1,
								description: `At most ${limits.maxOptions} per question.`,
							},
						),
					},
					{ additionalProperties: false },
				),
				{
					minItems: 1,
					description: `At most ${limits.maxQuestions} per call.`,
				},
			),
		},
		{ additionalProperties: false },
	);
}

export function createExtension(pi: ExtensionAPI): void {
	const config = loadConfig({ agentDir: getAgentDir() });
	const toolName = config.tools.ask.name;
	const guidance = (text: string) => text.replaceAll(PLACEHOLDER, toolName);

	const parameters = buildParameters(config.limits);
	const tool: ToolDefinition<typeof parameters, AskDetails> = {
		name: toolName,
		label: "Ask",
		description: guidance(config.guidance.description),
		promptSnippet:
			config.guidance.promptSnippet === ""
				? undefined
				: guidance(config.guidance.promptSnippet),
		promptGuidelines: config.guidance.promptGuidelines.map(guidance),
		parameters,
		// 支持的模型在采样阶段就按 schema 生成，形状错误长不出来；不支持时回落到普通工具。
		constrainedSampling: { type: "json_schema", strict: "prefer" },
		exposure: "model-only",
		executionMode: "sequential",
		renderCall(args, theme, context) {
			const labels = Array.isArray(args.questions)
				? callLabels(args.questions)
				: "";
			const component = textComponent(context.lastComponent);
			component.setText(
				labels === ""
					? theme.fg("toolTitle", theme.bold("Ask"))
					: `${theme.fg("toolTitle", theme.bold("Ask"))} ${theme.fg("muted", labels)}`,
			);
			return component;
		},
		renderResult(result, options, theme, context) {
			const details = result.details;
			if (details === undefined) {
				const content = result.content[0];
				return new Text(content?.type === "text" ? content.text : "", 0, 0);
			}
			// 回放旧记录或坏参数时 args 可能没有 questions：退化成只靠 details 的最小渲染。
			const questions = Array.isArray(context.args?.questions)
				? context.args.questions
				: [];
			const lines = options.expanded
				? expandedLines(details, questions)
				: resultLines(details, questions);
			const text = lines
				.map((line) =>
					line.kind === "answer"
						? line.text
						: line.text
								.split("\n")
								.map((part) => theme.fg("muted", part))
								.join("\n"),
				)
				.join("\n");
			const component = textComponent(context.lastComponent);
			component.setText(text);
			return component;
		},
		execute: async (_toolCallId, params, signal, _onUpdate, ctx) => {
			const questions = parseAskInput(params, config.limits);
			if (ctx.mode !== "tui" || typeof ctx.ui?.custom !== "function") {
				throw new Error(
					`${toolName} needs the interactive TUI. Do not retry it in this session.`,
				);
			}

			pi.events.emit("herdr:blocked", { active: true, label: toolName });
			let component: AskComponent | undefined;
			// 宿主中止整轮时组件也得关掉，否则对话框挂在那儿等不到结果。
			const abortComponent = () => component?.abort();
			signal?.addEventListener("abort", abortComponent);
			try {
				const outcome = await ctx.ui.custom<Outcome>(
					(tui, theme, _keybindings, done) => {
						component = new AskComponent(questions, config, tui, theme, done);
						// 挂载前就已中止时 addEventListener 不会再补发。
						if (signal?.aborted) component.abort();
						return component;
					},
					{
						blocked: {
							kind: "question",
							message: questions[0]?.question ?? toolName,
						},
					},
				);
				if (outcome.kind === "abort") {
					if (!signal?.aborted) ctx.abort();
					return {
						content: [
							{ type: "text" as const, text: summarize(outcome, questions) },
						],
						details: { answers: [], aborted: true },
						terminate: true,
					};
				}
				return {
					content: [
						{ type: "text" as const, text: summarize(outcome, questions) },
					],
					details: {
						answers: outcome.answers,
						...(outcome.skipped.length > 0 ? { skipped: outcome.skipped } : {}),
						aborted: false,
					},
				};
			} finally {
				signal?.removeEventListener("abort", abortComponent);
				pi.events.emit("herdr:blocked", { active: false, label: toolName });
			}
		},
	};
	pi.registerTool(tool);

	// 没有界面时撤下工具，模型直接用文字提问，不必先失败一次。
	// 只改本进程的暴露方式，同一会话回到 TUI 后照常可用。
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") pi.registerTool({ ...tool, exposure: "hidden" });
	});
}
