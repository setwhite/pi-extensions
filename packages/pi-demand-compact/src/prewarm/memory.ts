import { estimateTokens } from "../pages/index.ts";

const PRIORITY = ["constraints", "next", "goal", "decisions", "progress"];
const HEADER = "## Working state (summary; newer messages take precedence)";

/** 提取上一轮工作记忆中的 constraints 条目，供预热提醒模型保留。 */
export function constraintsOf(memory: string | undefined): string[] {
	if (!memory) return [];
	const items: string[] = [];
	for (const line of memory.split(/\r?\n/)) {
		const match = /^-\s*constraints:\s*(.+)$/i.exec(line.trim());
		const value = match?.[1]?.trim();
		if (value) items.push(value);
	}
	return items;
}

export function workingMemory(
	text: string,
	budget: number,
	previous: string | undefined,
	request: string | undefined,
): string | undefined {
	if (!budget) return;
	const facts = new Map<string, Set<string>>();
	for (const line of text.split(/\r?\n/)) {
		const match = /^([a-z]+):\s*(.+)$/i.exec(line.trim());
		const key = match?.[1]?.toLowerCase();
		const value = match?.[2]?.trim();
		if (!key || !PRIORITY.includes(key) || !value) continue;
		const values = facts.get(key) ?? new Set<string>();
		values.add(value);
		facts.set(key, values);
	}
	if (!facts.size) {
		if (previous && estimateTokens(previous) <= budget) return previous;
		if (!request) return;
		const fallback = `${HEADER}\n- request excerpt: ${request}`;
		return estimateTokens(fallback) <= budget ? fallback : undefined;
	}

	// 共用预算，按完整事实取舍。截断否定或条件可能反转一条约束的含义。
	let memory = HEADER;
	for (const key of PRIORITY) {
		for (const fact of facts.get(key) ?? []) {
			const candidate = `${memory}\n- ${key}: ${fact}`;
			if (estimateTokens(candidate) <= budget) memory = candidate;
		}
	}
	return memory === HEADER ? undefined : memory;
}
