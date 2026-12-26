import { pad, WORKING_STATE } from "../directory/index.ts";
import { estimateTokens } from "../pages/index.ts";
import type { DirectorySnapshot, PrewarmJob } from "./types.ts";

const HEADER = `${WORKING_STATE} (newer user instructions override older ones and model notes)\n`;
// 旧块会在后续每轮重复输入，仅保留最近一段短交接。
const CARRY_TOKENS = 256;
const NOTES = "### Model notes\n";
type Memory = Pick<DirectorySnapshot, "memory" | "requests">;
type Section = { index: number; text: string };
const TRUNCATED = "[truncated; full request: ";

type UserPart = {
	readonly page: number;
	readonly path: string;
	readonly part: number;
	readonly content: string;
};

type UserRequest = {
	readonly index: number;
	readonly parts: readonly UserPart[];
};

function userRequests(
	pages: readonly PrewarmJob["pages"][number][],
): UserRequest[] {
	const requests = new Map<number, { index: number; parts: UserPart[] }>();
	for (const { entry, page } of pages) {
		for (const turn of page.turns) {
			for (const item of turn.entries) {
				if (item.role !== "user") continue;
				let request = requests.get(item.index);
				if (!request) {
					request = { index: item.index, parts: [] };
					requests.set(item.index, request);
				}
				request.parts.push({
					page: entry.number,
					path: entry.path,
					part: item.part ?? 1,
					content: item.content,
				});
			}
		}
	}
	return [...requests.values()].sort((left, right) => left.index - right.index);
}

function requestText(request: UserRequest): string {
	return request.parts.map((part) => part.content).join("");
}

function requestPointers(request: UserRequest): string {
	const seen = new Set<string>();
	const labels: string[] = [];
	for (const part of request.parts) {
		const key = `${part.path}:${part.page}:${part.part}`;
		if (seen.has(key)) continue;
		seen.add(key);
		const path = part.path.replaceAll("\\", "/");
		const suffix = part.part > 1 ? ` part=${part.part}` : "";
		labels.push(`${path} (p${pad(part.page)}${suffix})`);
	}
	return labels.join("; ");
}

function truncateText(text: string, budget: number): string {
	if (estimateTokens(text) <= budget) return text;
	const points = Array.from(text);
	const fits = (count: number): boolean =>
		estimateTokens(points.slice(0, count).join("")) <= budget;
	let low = 0;
	let high = points.length;
	while (low < high) {
		const middle = Math.ceil((low + high) / 2);
		if (fits(middle)) low = middle;
		else high = middle - 1;
	}
	return points.slice(0, low).join("");
}

/** 截断标记也算进预算，返回内容整体不超过 budget。 */
function fitWithSuffix(text: string, suffix: string, budget: number): string {
	if (estimateTokens(text) <= budget) return text;
	const suffixTokens = estimateTokens(suffix);
	if (suffixTokens >= budget) return truncateText(suffix.trimStart(), budget);
	const prefix = truncateText(text, budget - suffixTokens).trimEnd();
	return prefix ? `${prefix}${suffix}` : suffix.trimStart();
}

function heading(index: number) {
	return `### User request t${index}\n`;
}

function requestSection(request: UserRequest, budget: number): string {
	const text = requestText(request);
	const suffix = `\n\n${TRUNCATED}${requestPointers(request)}]`;
	return heading(request.index) + fitWithSuffix(text, suffix, budget);
}

function recentRequestMemory(
	pages: readonly PrewarmJob["pages"][number][],
	budget: number,
	totalBudget: number,
): Section[] {
	if (!budget || !totalBudget) return [];
	const requests = userRequests(pages);
	const sections: Section[] = [];
	let used = 0;
	for (const request of requests.toReversed()) {
		const headingTokens = estimateTokens(heading(request.index));
		const separatorTokens = sections.length ? 1 : 0;
		const remaining = totalBudget - used - separatorTokens - headingTokens;
		if (remaining <= 0) break;
		const section = requestSection(request, Math.min(budget, remaining));
		sections.unshift({ index: request.index, text: section });
		used += separatorTokens + estimateTokens(section);
	}
	return sections;
}

function fitModelMemory(
	text: string,
	budget: number,
): { readonly text?: string } {
	const value = text.trim();
	if (!value || !budget) return {};
	if (estimateTokens(value) <= budget) return { text: value };
	return {
		text: fitWithSuffix(value, "\n[working memory truncated]", budget),
	};
}

/** 只用本轮摘要和热区之外的余量，按新到旧继承连续的请求块；不重截旧请求。 */
export function carryRequests(
	current: Memory,
	earlier: Iterable<Section>,
	budget: number,
	totalBudget: number,
	room: number,
): Memory | undefined {
	if (!budget || !totalBudget || room <= 0) return;
	if (current.memory && !current.memory.startsWith(HEADER)) return;
	const ranges = current.requests ?? [];
	const used = ranges.length
		? estimateTokens(
				current.memory?.slice(HEADER.length, ranges.at(-1)?.end) ?? "",
			)
		: 0;
	let available = Math.min(
		CARRY_TOKENS,
		totalBudget - used,
		room -
			estimateTokens(!current.memory ? HEADER : ranges.length ? "" : NOTES),
	);
	const added: Section[] = [];
	let before = ranges[0]?.index ?? Infinity;
	for (const item of earlier) {
		const title = heading(item.index);
		const cost = estimateTokens(`${item.text}\n\n`);
		if (
			item.index >= before ||
			!item.text.startsWith(title) ||
			cost > available ||
			estimateTokens(item.text.slice(title.length)) > budget
		)
			break;
		added.push(item);
		available -= cost;
		before = item.index;
	}
	if (!added.length) return;
	const prefix = compose(added.reverse());
	if (!current.memory || !prefix.memory || !prefix.requests) return prefix;
	// 只在开头插入旧块，已有原文、模型摘要和其中形似标题的内容均不重新解析。
	const shift = prefix.memory.length + 2 - HEADER.length;
	return {
		memory: `${prefix.memory}\n\n${ranges.length ? "" : NOTES}${current.memory.slice(HEADER.length)}`,
		requests: [
			...prefix.requests,
			...ranges.map(({ index, start, end }) => ({
				index,
				start: start + shift,
				end: end + shift,
			})),
		],
	};
}

/** 工作记忆：程序保留压缩范围内的用户请求原文，模型自由写其余摘要。 */
export function workingMemory(
	pages: readonly PrewarmJob["pages"][number][],
	modelText: string,
	recentBudget: number,
	recentTotalBudget: number,
	modelBudget: number,
): Memory {
	const recent = recentRequestMemory(pages, recentBudget, recentTotalBudget);
	const model = fitModelMemory(modelText, modelBudget);
	return compose(recent, model.text);
}

function compose(recent: readonly Section[], model?: string): Memory {
	if (!recent.length && !model) return {};
	let memory = HEADER;
	const requests = [];
	for (const { index, text } of recent) {
		if (requests.length) memory += "\n\n";
		const start = memory.length;
		memory += text;
		requests.push({ index, start, end: memory.length });
	}
	if (model) memory += (requests.length ? `\n\n${NOTES}` : "") + model;
	return { memory, ...(requests.length && { requests }) };
}
