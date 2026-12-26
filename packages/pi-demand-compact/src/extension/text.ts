export function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function firstLine(text: string): string {
	return (text.split(/\r?\n/, 1)[0] ?? "").trim();
}

export function slash(path: string): string {
	return path.replaceAll("\\", "/");
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

type RenderCall = (block: Record<string, unknown>) => string;

/** 投影、计量和冷页共用块格式；只有冷页需要替换工具参数并标注调用 ID。 */
export function contentText(
	content: unknown,
	includeThinking = true,
	renderCall?: RenderCall,
): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((block) => blockText(block, includeThinking, renderCall))
		.filter((part) => part !== "")
		.join("\n");
}

function blockText(
	block: unknown,
	includeThinking: boolean,
	renderCall?: RenderCall,
): string {
	if (!isRecord(block)) return "";
	if (block.type === "text") {
		return typeof block.text === "string" ? block.text : "";
	}
	if (block.type === "thinking") {
		if (!includeThinking) return "";
		if (typeof block.thinking === "string") return block.thinking;
		return typeof block.text === "string" ? block.text : "";
	}
	if (block.type === "toolCall") {
		if (renderCall) return renderCall(block);
		return `${String(block.name)} ${JSON.stringify(block.arguments)}`;
	}
	if (block.type === "image") return "[image]";
	return "";
}
