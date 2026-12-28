import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type { Fleet } from "../fleet/index.ts";
import { ToolError } from "../protocol/index.ts";
import { outputSchema, type SubagentOutput } from "./output.ts";
import { parameters, type SubagentParameters } from "./schema.ts";
import { toolText } from "./text.ts";

export type SubagentTool = ToolDefinition<typeof parameters, unknown>;

/** structuredContent 给 codemode 脚本用，拿到的是对象，不用再解析文本。 */
type JsonObject = { [key: string]: never };

function ok(payload: SubagentOutput, note?: string) {
	const text =
		note === undefined || note === ""
			? JSON.stringify(payload)
			: `${JSON.stringify(payload)}\n${note}`;
	return {
		content: [{ type: "text" as const, text }],
		details: payload,
		structuredContent: payload as unknown as JsonObject,
		isError: false,
	};
}

function failed(code: string, message: string) {
	return {
		content: [{ type: "text" as const, text: `${code}: ${message}` }],
		details: { code },
		isError: true,
	};
}

export interface SubagentToolDeps {
	config: Config;
	service: () => Fleet | Promise<Fleet>;
	/** 由入口判定的 herdr 身份：为假时只回 `not_in_herdr`，不碰服务。 */
	inHerdr: boolean;
}

function missingParameter(params: SubagentParameters): string | undefined {
	switch (params.action) {
		case "spawn":
			if (!params.id) return "spawn requires id";
			if (!params.objective) return "spawn requires objective";
			return;
		case "steer":
			if (!params.id) return "steer requires id";
			if (!params.message) return "steer requires message";
			return;
		case "stop":
			if (!params.id) return "stop requires id";
			return;
		case "inspect":
			return;
	}
	return;
}

export function createSubagentTool({
	config,
	service,
	inHerdr,
}: SubagentToolDeps) {
	const text = toolText(config);
	return {
		name: config.toolName,
		label: "Subagent",
		description: text.description,
		promptSnippet: text.promptSnippet,
		promptGuidelines: text.promptGuidelines,
		parameters,
		outputSchema,
		async execute(_toolCallId: string, params: SubagentParameters) {
			if (!inHerdr) {
				return failed(
					"not_in_herdr",
					"run pi inside a herdr pane; there is no fallback",
				);
			}
			const missing = missingParameter(params);
			if (missing !== undefined) {
				return failed("invalid_params", missing);
			}
			try {
				const fleet = await service();
				switch (params.action) {
					case "spawn": {
						const { action: _action, ...request } = params;
						return ok(await fleet.spawn(request), text.spawnNote);
					}
					case "steer":
						return ok(
							await fleet.steer(params.id, params.message, params.after),
						);
					case "stop":
						return ok(
							await fleet.stop(params.id, {
								removeWorktree: params.removeWorktree,
							}),
						);
					case "inspect":
						return ok({ runs: await fleet.inspect(params.id) });
				}
			} catch (error) {
				if (error instanceof ToolError) {
					return failed(error.code, error.message);
				}
				throw error;
			}
		},
	};
}
