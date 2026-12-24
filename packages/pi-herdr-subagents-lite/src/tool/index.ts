import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type { RunService } from "../run/index.ts";
import { parameters, type SubagentParameters } from "./schema.ts";
import { toolText } from "./text.ts";

export type SubagentTool = ToolDefinition<typeof parameters>;

function ok(payload: unknown, note?: string) {
	const text =
		note === undefined || note === ""
			? JSON.stringify(payload)
			: `${JSON.stringify(payload)}\n${note}`;
	return {
		content: [{ type: "text" as const, text }],
		details: payload,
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
	service: () => RunService | Promise<RunService>;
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
			const { spawnFace, steerFace, stopFace, ToolError, viewFace } =
				await import("../run/index.ts");
			try {
				const runs = await service();
				switch (params.action) {
					case "spawn":
						return ok(spawnFace(await runs.spawn(params)), text.spawnNote);
					case "steer":
						return ok(steerFace(await runs.steer(params.id, params.message)));
					case "stop":
						return ok(
							stopFace(
								await runs.stop(params.id, {
									removeWorktree: params.removeWorktree,
								}),
							),
						);
					case "inspect":
						return ok(runs.inspect(params.id).map(viewFace));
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
