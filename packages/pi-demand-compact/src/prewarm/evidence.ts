import { isEnvelopeLine } from "../directory/index.ts";
import type { PagePlan } from "../pages/index.ts";

// 只摘取正文单行，跳过工具信封、调用参数和已生成的归档指针。
function* evidenceLines(text: string) {
	for (const [raw] of text.matchAll(/[^\r\n\u2028\u2029]+/g)) {
		const line = raw.trim();
		if (
			!line ||
			isEnvelopeLine(line) ||
			/^(?:Script completed|Wall time |Output:|==> |[{}[\]]|\S+ \{\s*(?:"|}|$)|When checking |```)/.test(
				line,
			)
		)
			continue;
		if (/-----BEGIN .*PRIVATE KEY/.test(line)) return;
		if (
			/\/tools\/[^/]+\/[0-9a-f]{8}\.md|(?:authorization|password|api[_-]?key|token|secret)["']?\s*[:=]|\bBearer\s|\p{Cc}/iu.test(
				line,
			)
		)
			continue;
		yield line;
	}
}

export function evidenceLine(
	text: string,
	maxChars: number,
): string | undefined {
	const line = evidenceLines(text).next().value;
	if (!line) return undefined;
	return Array.from(line.slice(0, maxChars * 2))
		.slice(0, maxChars)
		.join("");
}

// 只提取完整的测试计数行，不截出部分通过数或任意尾随文本。
const TEST_COUNTS =
	/^Tests?:?\s+\d+ (?:passed|failed)(?:\s*[,|]\s*\d+ (?:passed|failed|skipped|todo|total))*(?:\s+\(\d+\))?$/i;

// 模型漏写时优先用本页最近的说明或实测证据，不把继承的 task 当成本页事实。
export function pageEvidence(
	page: PagePlan,
	maxChars: number,
	request?: string,
): string | undefined {
	let note: string | undefined;
	let result: string | undefined;
	let location: string | undefined;
	let output: string | undefined;
	let command: string | undefined;
	for (const turn of page.turns) {
		for (const entry of turn.entries) {
			if (entry.role === "user" || entry.role === "other") continue;
			if (entry.tool) command = evidenceLine(entry.tool, maxChars) ?? command;
			if (entry.part) continue;
			const text = entry.evidence ?? (entry.sourceBounds ? "" : entry.content);
			if (entry.role === "assistant") {
				note = evidenceLine(text, maxChars) ?? note;
				continue;
			}
			let first: string | undefined;
			for (const line of evidenceLines(text)) {
				if (TEST_COUNTS.test(line)) {
					result = line.length <= maxChars ? line : undefined;
				} else {
					first ??= line;
				}
			}
			if (!first || /^ok$/i.test(first)) continue;
			output = first;
			if (/^(?:\S+:)?\d+:\s*\S/.test(first)) location = first;
		}
	}
	if (note || result) return note ?? result;
	if (!output) return command;
	return (
		evidenceLine(request ?? "", maxChars) ??
		evidenceLine(location ?? output, maxChars)
	);
}

// 仅定位主会话中的页边界；不能用继承的 task 推断本页主题。
export function pageBounds(page: PagePlan, maxChars: number): string[] {
	const entries = page.turns.flatMap((turn) => turn.entries);
	const first = entries.find((entry) => entry.content.trim());
	const last = entries.findLast((entry) => entry.content.trim());
	if (!first || !last) return [];
	const start = first.sourceBounds?.[0] ?? first.content;
	const end = last.sourceBounds?.at(-1) ?? last.content;
	return textBounds(start, maxChars, end);
}

export function textBounds(
	text: string,
	maxChars: number,
	tail = text,
): string[] {
	const start = text.trimStart();
	const end = tail.trimEnd();
	if (!start || !end) return [];
	const opening = Array.from(start.slice(0, maxChars * 2))
		.slice(0, maxChars)
		.join("");
	const closing = Array.from(end.slice(-maxChars * 2))
		.slice(-maxChars)
		.join("");
	return opening === closing ? [opening] : [opening, closing];
}
