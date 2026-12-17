import type {
	ContextEditableContent,
	SessionBoundaryDraft,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import {
	estimateTokens,
	type PageWriteTarget,
	type PreparedToolFile,
	prepareToolFile,
	toolLines,
} from "../pages/index.ts";
import {
	evidenceLine,
	type PrewarmToolItem,
	textBounds,
} from "../prewarm/index.ts";
import { firstLine, isRecord, slash } from "./text.ts";
import type { AgentMessage, ToolCallInput, ViewEntry } from "./types.ts";

const TARGET_KEYS = [
	"command",
	"path",
	"file",
	"file_path",
	"url",
	"query",
	"id",
] as const;

const METADATA_KEYS = new Set<string>([
	"path",
	"file",
	"file_path",
	"url",
	"query",
	"id",
	"action",
	"name",
	"offset",
	"limit",
]);

export function toolInputKey(entryId: string, toolCallId: string): string {
	return `${entryId}:${toolCallId}`;
}

/** 从 toolCall 参数提取简短目标标识（命令、路径或 URL）。 */
export function extractToolTarget(
	args: Record<string, unknown>,
): string | undefined {
	for (const key of TARGET_KEYS) {
		const value = args[key];
		if (typeof value === "string" && value.trim() !== "") {
			return firstLine(value);
		}
	}
	return undefined;
}

/** 提取一条 assistant 消息中超过阈值的大工具调用输入。 */
export function extractOversizedInputs(
	message: AgentMessage,
	config: Config,
): ToolCallInput[] {
	if (
		!config.tools.enabled ||
		message.role !== "assistant" ||
		!Array.isArray(message.content)
	) {
		return [];
	}
	const excluded = new Set(config.tools.excludeTools);
	const result: ToolCallInput[] = [];
	for (const block of message.content) {
		if (!isRecord(block) || block.type !== "toolCall") continue;
		const id = typeof block.id === "string" ? block.id : "";
		const name = typeof block.name === "string" ? block.name : "";
		if (!id || !name || excluded.has(name)) continue;
		if (!isRecord(block.arguments)) continue;
		const serialized = JSON.stringify(block.arguments);
		const tokens = estimateTokens(serialized);
		if (tokens <= config.tools.maxInputTokens) continue;
		const dominant = dominantStringField(
			block.arguments,
			config.tools.maxInputTokens,
		);
		const content =
			dominant === undefined
				? JSON.stringify(block.arguments, null, 2)
				: dominant.value;
		result.push({
			id,
			name,
			target: extractToolTarget(block.arguments),
			...(dominant === undefined ? {} : { field: dominant.key }),
			content,
			tokens,
			signed:
				typeof block.thoughtSignature === "string" &&
				block.thoughtSignature !== "",
		});
	}
	return result;
}

function dominantStringField(
	args: Record<string, unknown>,
	thresholdTokens: number,
): { key: string; value: string } | undefined {
	let best: { key: string; value: string; tokens: number } | undefined;
	for (const [key, value] of Object.entries(args)) {
		if (typeof value !== "string") continue;
		const tokens = estimateTokens(value);
		if (best === undefined || tokens > best.tokens) {
			best = { key, value, tokens };
		}
	}
	if (best === undefined || best.tokens <= Math.floor(thresholdTokens * 0.5)) {
		return undefined;
	}
	return { key: best.key, value: best.value };
}

export function archivedLine(
	template: string,
	about: string,
	path: string,
): string {
	return template.replace(/\{about\}|\{path\}/g, (key) =>
		key === "{about}" ? about : slash(path),
	);
}

export function outputAbout(
	entry: ViewEntry,
	hint: string | undefined,
	maxChars: number,
): string {
	if (hint) return hint;
	const tool = entry.toolName ?? "tool";
	const target =
		entry.command ?? (entry.toolTarget && `${tool} ${entry.toolTarget}`);
	return (
		evidenceLine(firstLine(target ?? ""), maxChars) ??
		evidenceLine(entry.text, maxChars) ??
		evidenceLine(`${tool} output`, maxChars) ??
		"output".slice(0, maxChars)
	);
}

function inputAbout(
	input: ToolCallInput,
	hint: string | undefined,
	maxChars: number,
): string {
	if (hint) return hint;
	const label = `${input.name} input`;
	const about = input.target ? `${label} (${firstLine(input.target)})` : label;
	return (
		evidenceLine(about, maxChars) ??
		evidenceLine(label, maxChars) ??
		"input".slice(0, maxChars)
	);
}

export function prepareOutputFile(
	entry: ViewEntry,
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
): Promise<PreparedToolFile> {
	return prepareToolFile(
		{
			toolName: entry.toolName ?? "tool",
			direction: "output",
			target: entry.command ?? entry.toolTarget,
			content: entry.text,
		},
		target,
	);
}

export function prepareInputFile(
	input: ToolCallInput,
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
): Promise<PreparedToolFile> {
	return prepareToolFile(
		{
			toolName: input.name,
			direction: "input",
			target: input.target,
			field: input.field,
			content: input.content,
		},
		target,
	);
}

/** 为一批条目中所有未卸载的大工具输出与输入准备内存文件（零写盘）。 */
export async function prepareEntryToolFiles(
	entries: readonly ViewEntry[],
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
	config: Config,
): Promise<Map<string, PreparedToolFile>> {
	const files = new Map<string, PreparedToolFile>();
	if (!config.tools.enabled) return files;
	for (const entry of entries) {
		if (entry.offloaded === true) continue;
		if (
			entry.kind === "toolResult" &&
			entry.toolExcluded !== true &&
			entry.tokens > config.tools.maxOutputTokens
		) {
			files.set(entry.id, await prepareOutputFile(entry, target));
		} else if (entry.kind === "assistant" && entry.oversizedInputs?.length) {
			for (const input of entry.oversizedInputs) {
				files.set(
					toolInputKey(entry.id, input.id),
					await prepareInputFile(input, target),
				);
			}
		}
	}
	return files;
}

/** 收集预热需要顺手写语义提示的大工具（覆盖全分支，含当前热区）。 */
export function collectPrewarmTools(
	entries: readonly ViewEntry[],
	config: Config,
): PrewarmToolItem[] {
	if (!config.tools.enabled) return [];
	const items: PrewarmToolItem[] = [];
	const maxChars = config.index.maxAnchorChars;
	let seq = 0;
	for (const entry of entries) {
		if (entry.offloaded === true) continue;
		if (
			entry.kind === "toolResult" &&
			entry.toolExcluded !== true &&
			entry.tokens > config.tools.maxOutputTokens
		) {
			seq += 1;
			items.push({
				key: entry.id,
				listEntry: {
					id: `o${seq}`,
					toolName: entry.toolName ?? "tool",
					direction: "output",
					target: entry.command ?? entry.toolTarget,
					lines: toolLines(entry.text),
					bounds: textBounds(entry.text, maxChars),
				},
			});
		} else if (
			entry.kind === "assistant" &&
			config.tools.editInputs &&
			entry.oversizedInputs?.length
		) {
			for (const input of entry.oversizedInputs) {
				if (input.signed) continue;
				seq += 1;
				items.push({
					key: toolInputKey(entry.id, input.id),
					listEntry: {
						id: `o${seq}`,
						toolName: input.name,
						direction: "input",
						target: input.target,
						lines: toolLines(input.content),
						bounds: textBounds(input.content, maxChars),
					},
				});
			}
		}
	}
	return items;
}

/** 构造改写 assistant 大工具输入的 context_edit；完整保留 thinking、签名与非大块。 */
export function buildAssistantInputEdit(
	entry: ViewEntry,
	filesByCallId: ReadonlyMap<string, PreparedToolFile>,
	hints: Readonly<Record<string, string>> | undefined,
	config: Config,
): SessionBoundaryDraft | undefined {
	if (!entry.assistantContent || !entry.oversizedInputs?.length) {
		return undefined;
	}
	const inputsById = new Map(
		entry.oversizedInputs.map((input) => [input.id, input]),
	);
	let changed = false;
	const content = entry.assistantContent.map((block) => {
		if (!isRecord(block) || block.type !== "toolCall") return block;
		const id = typeof block.id === "string" ? block.id : "";
		const input = inputsById.get(id);
		const file = filesByCallId.get(id);
		if (!input || !file || input.signed || !isRecord(block.arguments)) {
			return block;
		}
		const hint = hints?.[toolInputKey(entry.id, id)];
		const pointer = archivedLine(
			config.prompt.toolInputArchived,
			inputAbout(input, hint, config.index.maxPointerChars),
			file.path,
		);
		const nextArgs = rewriteArguments(block.arguments, input.field, pointer);
		changed = true;
		return { ...block, arguments: nextArgs };
	});
	if (!changed) return undefined;
	return {
		type: "context_edit",
		targetId: entry.id,
		replacement: {
			content: content as ContextEditableContent,
		},
	};
}

function rewriteArguments(
	args: Record<string, unknown>,
	field: string | undefined,
	pointer: string,
): Record<string, unknown> {
	if (field !== undefined && field in args) {
		return { ...args, [field]: pointer };
	}
	const next: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(args)) {
		if (
			METADATA_KEYS.has(key) &&
			(typeof value === "string"
				? value.length <= 256
				: typeof value === "number" || typeof value === "boolean")
		) {
			next[key] = value;
		}
	}
	next.archived = pointer;
	return next;
}

/** 渲染进冷页的正文：剔除 thinking，且把未卸载的大工具输出/输入替换成按需指针。 */
export function renderColdEntryText(
	entry: ViewEntry,
	files: ReadonlyMap<string, PreparedToolFile>,
	config: Config,
	hints?: Readonly<Record<string, string>>,
): { content: string; toolEvidence?: string } {
	if (entry.kind === "toolResult") {
		const file = files.get(entry.id);
		if (file) {
			const about = outputAbout(
				entry,
				hints?.[entry.id],
				config.index.maxPointerChars,
			);
			return {
				content: archivedLine(config.prompt.archived, about, file.path),
				toolEvidence: about,
			};
		}
		return { content: entry.pageText };
	}
	if (
		entry.kind === "assistant" &&
		entry.assistantContent &&
		entry.oversizedInputs?.length
	) {
		const inputsById = new Map(
			entry.oversizedInputs.map((input) => [input.id, input]),
		);
		const parts: string[] = [];
		let toolEvidence: string | undefined;
		for (const block of entry.assistantContent) {
			if (!isRecord(block)) continue;
			if (block.type === "thinking") {
				if (!config.pages.stripThinking) {
					const thinking =
						typeof block.thinking === "string"
							? block.thinking
							: typeof block.text === "string"
								? block.text
								: "";
					if (thinking) parts.push(thinking);
				}
				continue;
			}
			if (block.type === "text") {
				if (typeof block.text === "string" && block.text !== "") {
					parts.push(block.text);
				}
				continue;
			}
			if (block.type === "image") {
				parts.push("[image]");
				continue;
			}
			if (block.type === "toolCall") {
				const id = typeof block.id === "string" ? block.id : "";
				const input = inputsById.get(id);
				const file = files.get(toolInputKey(entry.id, id));
				if (input && file && isRecord(block.arguments)) {
					const about = inputAbout(
						input,
						hints?.[toolInputKey(entry.id, id)],
						config.index.maxPointerChars,
					);
					toolEvidence ??= about;
					const pointer = archivedLine(
						config.prompt.toolInputArchived,
						about,
						file.path,
					);
					const compactArgs = rewriteArguments(
						block.arguments,
						input.field,
						pointer,
					);
					parts.push(`${String(block.name)} ${JSON.stringify(compactArgs)}`);
				} else {
					parts.push(
						`${String(block.name)} ${JSON.stringify(block.arguments)}`,
					);
				}
			}
		}
		return { content: parts.join("\n"), toolEvidence };
	}
	return { content: entry.pageText };
}
