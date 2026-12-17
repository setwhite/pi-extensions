import { estimateTokens } from "../pages/index.ts";

const PRIMARY = ["constraints", "next"] as const;
const SECONDARY = ["goal", "decisions", "progress"] as const;
const PRIORITY = [...PRIMARY, ...SECONDARY];
type Field = (typeof PRIORITY)[number];
const HEADER = "## Working state (summary; newer messages take precedence)";

// 临时 oN 编号只在单次预热清单中有效。排除模型名等带连字符后缀或嵌在词内的写法。
const TEMP_REF =
	/(?<![A-Za-z0-9_-])o\d+(?:\s*(?:[-–—~～－]|\.{2,}|至|到)\s*o\d+|\s+to\s+o\d+)*(?![A-Za-z0-9_])(?!-[A-Za-z0-9])(?!\.\d)/;

type Fact = { readonly field: Field; readonly value: string };

function parseFactLine(raw: string): Fact | undefined {
	const line = raw.trim().replace(/^(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)/, "");
	const match = /^([*_`]*)([a-z]+)(?:\1)?\s*[:：](?:\1)?\s*(.*)$/i.exec(line);
	const label = match?.[2]?.toLowerCase();
	const field = PRIORITY.find((key) => key === label);
	const value = match?.[3]?.trim();
	return field && value ? { field, value } : undefined;
}

function extractFacts(text: string): Map<Field, string[]> {
	const parsed = new Map<Field, Set<string>>();
	for (const line of text.split(/\r?\n/)) {
		const fact = parseFactLine(line);
		if (!fact || TEMP_REF.test(fact.value)) continue;
		const values = parsed.get(fact.field) ?? new Set<string>();
		values.add(fact.value);
		parsed.set(fact.field, values);
	}
	const facts = new Map<Field, string[]>();
	const seen = new Set<string>();
	for (const field of PRIORITY) {
		const values: string[] = [];
		for (const value of parsed.get(field) ?? []) {
			if (seen.has(value)) continue;
			seen.add(value);
			values.push(value);
		}
		if (values.length > 0) facts.set(field, values);
	}
	return facts;
}

function previousMemory(
	previous: string | undefined,
	budget: number,
): string | undefined {
	if (!previous) return undefined;
	const lines = previous.split(/\r?\n/);
	const kept = lines.filter(
		(line) => parseFactLine(line)?.field !== "progress" && !TEMP_REF.test(line),
	);
	if (!kept.some((line) => line.trim() && !line.trim().startsWith("#")))
		return undefined;
	const sanitized =
		kept.length === lines.length
			? previous
			: kept.join(previous.includes("\r\n") ? "\r\n" : "\n");
	return estimateTokens(sanitized) <= budget ? sanitized : undefined;
}

/** 提取上一轮工作记忆中的 constraints 条目，供预热提醒模型保留。 */
export function constraintsOf(memory: string | undefined): string[] {
	if (!memory) return [];
	const items: string[] = [];
	for (const line of memory.split(/\r?\n/)) {
		const fact = parseFactLine(line);
		if (fact?.field !== "constraints" || TEMP_REF.test(fact.value)) continue;
		items.push(fact.value);
	}
	return items;
}

export function workingMemory(
	text: string,
	budget: number,
	previous: string | undefined,
	request: string | undefined,
): { memory: string | undefined; overBudget: number } {
	if (!budget) return { memory: undefined, overBudget: 0 };
	const facts = extractFacts(text);
	const total = [...facts.values()].reduce(
		(sum, values) => sum + values.length,
		0,
	);
	if (total === 0) {
		const old = previousMemory(previous, budget);
		if (old !== undefined) return { memory: old, overBudget: 0 };
		if (!request || TEMP_REF.test(request))
			return { memory: undefined, overBudget: 0 };
		const fallback = `${HEADER}\n- request excerpt: ${request}`;
		return {
			memory: estimateTokens(fallback) <= budget ? fallback : undefined,
			overBudget: 0,
		};
	}

	// 共用预算，按完整事实取舍。截断否定或条件可能反转一条约束的含义。
	let memory = HEADER;
	const selected = new Set<string>();
	const add = (field: Field, fact: string): boolean => {
		if (selected.has(fact)) return false;
		const candidate = `${memory}\n- ${field}: ${fact}`;
		if (estimateTokens(candidate) > budget) return false;
		memory = candidate;
		selected.add(fact);
		return true;
	};
	for (const field of PRIMARY) {
		for (const fact of facts.get(field) ?? []) add(field, fact);
	}
	// 先给每类次要事实一次机会，再按优先级填余量。
	for (const field of SECONDARY) {
		facts.get(field)?.some((fact) => add(field, fact));
	}
	for (const field of SECONDARY) {
		for (const fact of facts.get(field) ?? []) add(field, fact);
	}
	return {
		memory: memory === HEADER ? undefined : memory,
		overBudget: total - selected.size,
	};
}
