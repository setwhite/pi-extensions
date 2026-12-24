import { pad, WORKING_STATE } from "../directory/text.ts";
import { estimateTokens } from "../pages/index.ts";
import type { PrewarmJob } from "./types.ts";

const HEADER = `${WORKING_STATE} (start here; newer messages override this summary)`;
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

function requestSection(request: UserRequest, budget: number): string {
	const heading = `### User request t${request.index}\n`;
	const text = requestText(request);
	const suffix = `\n\n${TRUNCATED}${requestPointers(request)}]`;
	return heading + fitWithSuffix(text, suffix, budget);
}

function recentRequestMemory(
	pages: readonly PrewarmJob["pages"][number][],
	budget: number,
	totalBudget: number,
): string | undefined {
	if (!budget || !totalBudget) return undefined;
	const requests = userRequests(pages);
	if (!requests.length) return undefined;
	const sections: string[] = [];
	let used = 0;
	for (const request of requests.toReversed()) {
		const headingTokens = estimateTokens(
			`### User request t${request.index}\n`,
		);
		const separatorTokens = sections.length ? 1 : 0;
		const remaining = totalBudget - used - separatorTokens - headingTokens;
		if (remaining <= 0) break;
		const section = requestSection(request, Math.min(budget, remaining));
		sections.unshift(section);
		used += separatorTokens + estimateTokens(section);
	}
	return sections.length ? sections.join("\n\n") : undefined;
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

/** 工作记忆：程序保留压缩范围内的用户请求原文，模型自由写其余摘要。 */
export function workingMemory(
	pages: readonly PrewarmJob["pages"][number][],
	modelText: string,
	recentBudget: number,
	recentTotalBudget: number,
	modelBudget: number,
): { readonly memory?: string } {
	const recent = recentRequestMemory(pages, recentBudget, recentTotalBudget);
	const model = fitModelMemory(modelText, modelBudget);
	const parts = [recent, model.text].filter(
		(part): part is string => part !== undefined,
	);
	if (!parts.length) return {};
	return { memory: `${HEADER}\n${parts.join("\n\n")}` };
}
