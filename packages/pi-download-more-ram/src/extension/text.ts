/** 从宿主消息的 content 里取可读文本：字符串、文本块数组都认，其余块（思考、工具调用）跳过。 */
export function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (typeof block === "string") {
			parts.push(block);
			continue;
		}
		if (typeof block !== "object" || block === null) continue;
		const { type, text } = block as { type?: unknown; text?: unknown };
		if (typeof text !== "string") continue;
		if (type !== undefined && type !== "text") continue;
		parts.push(text);
	}
	return parts.join("\n");
}
