import { estimateTokens } from "../pages/index.ts";

const RESUME_FIELDS = ["next", "goal", "decisions", "progress"] as const;
const PRIORITY = ["constraints", ...RESUME_FIELDS] as const;
type Field = (typeof PRIORITY)[number];
const HEADER =
	"## Working state (start here; newer messages override this summary)";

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

/** 提取上一轮工作记忆中的 constraints 条目，供预热提醒模型保留。 */
export function constraintsOf(memory: string | undefined): string[] {
	return memory ? (extractFacts(memory).get("constraints") ?? []) : [];
}

export function workingMemory(
	text: string,
	budget: number,
	previous: string | undefined,
	requests: readonly string[] = [],
	lastChange?: string,
): { memory: string | undefined; overBudget: number; memoryFields?: number } {
	if (!budget) return { memory: undefined, overBudget: 0 };
	const facts = extractFacts(text);
	// 只统计本轮模型返回的有效字段。继承的事实不能替代本批用户请求。
	const memoryFields = facts.size;
	if (!memoryFields && previous) {
		// 旧待办可能已完成，旧进度也不能当作本轮验证。其余事实按当前预算重新挑选。
		for (const [field, values] of extractFacts(previous)) {
			if (field !== "next" && field !== "progress") facts.set(field, values);
		}
	}
	if (lastChange && !facts.has("progress") && !TEMP_REF.test(lastChange)) {
		facts.set("progress", [lastChange]);
	}
	const total = new Set([...facts.values()].flat()).size;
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
	for (const fact of facts.get("constraints") ?? []) add("constraints", fact);
	// 先给每类事实一次机会，避免后续待办挤掉当前方案和已验证的进度。
	for (const field of RESUME_FIELDS) {
		facts.get(field)?.some((fact) => add(field, fact));
	}
	for (const field of RESUME_FIELDS) {
		for (const fact of facts.get(field) ?? []) add(field, fact);
	}
	const overBudget = total - selected.size;
	if (!memoryFields || !selected.size) {
		// 只保留本批待写页中的连续请求，最新请求优先，按原顺序展示。
		let excerpts = "";
		for (const request of requests.toReversed()) {
			if (TEMP_REF.test(request)) break;
			const next = `\n- request excerpt: ${request}${excerpts}`;
			if (estimateTokens(memory + next) > budget) break;
			excerpts = next;
		}
		memory += excerpts;
	}
	return {
		memory: memory === HEADER ? undefined : memory,
		overBudget,
		memoryFields,
	};
}
