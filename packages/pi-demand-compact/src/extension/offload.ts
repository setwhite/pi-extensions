import type {
	ExtensionContext,
	SessionBoundaryDraft,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import {
	estimateTokens,
	type PreparedToolFile,
	writePreparedToolFile,
} from "../pages/index.ts";
import type { OffloadEdit } from "../plan/index.ts";
import { pageTarget } from "./paths.ts";
import type { Snapshot } from "./project.ts";
import {
	archivedLine,
	buildAssistantInputEdit,
	outputAbout,
	prepareInputFile,
	prepareOutputFile,
} from "./tools.ts";
import type { WiringOptions } from "./types.ts";

export function estimatePointerTokens(
	config: Config,
	samplePath: string,
): number {
	return estimateTokens(
		archivedLine(config.prompt.archived, "tool output", samplePath),
	);
}

/**
 * 把大工具输入与输出写到独立目录 tools/<toolName>/<hash8>.md（不占用冷页页号），
 * 并生成对应的 context_edit 替换条目。一级冷区换出与二级热区卸载共用此逻辑。
 */
export async function writeToolOffloads(
	ctx: ExtensionContext,
	options: WiringOptions,
	snapshot: Snapshot,
	planned: readonly OffloadEdit[],
	hints?: Readonly<Record<string, string>>,
): Promise<{ toolFiles: string[]; edits: SessionBoundaryDraft[] }> {
	if (planned.length === 0) return { toolFiles: [], edits: [] };
	const { config, entries } = snapshot;
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	const target = pageTarget(config, ctx, options);
	const toolFiles: string[] = [];
	const edits: SessionBoundaryDraft[] = [];

	for (const edit of planned) {
		const item = byId.get(edit.entryId);
		if (item === undefined) {
			throw new Error(`missing source entry for offload: ${edit.entryId}`);
		}
		if (edit.direction === "input") {
			const inputs = (item.oversizedInputs ?? []).filter(
				(input) => !input.signed,
			);
			if (inputs.length === 0) continue;
			const filesByCallId = new Map<string, PreparedToolFile>();
			for (const input of inputs) {
				const file = await prepareInputFile(input, target);
				await writePreparedToolFile(file);
				filesByCallId.set(input.id, file);
				toolFiles.push(file.relPath);
			}
			const draft = buildAssistantInputEdit(item, filesByCallId, hints, config);
			if (draft) edits.push(draft);
			continue;
		}

		const file = await prepareOutputFile(item, target);
		await writePreparedToolFile(file);
		toolFiles.push(file.relPath);
		const about = outputAbout(
			item,
			hints?.[item.id],
			config.index.maxPointerChars,
		);
		edits.push({
			type: "context_edit",
			targetId: edit.entryId,
			replacement: {
				content: [
					{
						type: "text",
						text: archivedLine(config.prompt.archived, about, file.path),
					},
				],
			},
		});
	}
	return { toolFiles: [...new Set(toolFiles)], edits };
}
