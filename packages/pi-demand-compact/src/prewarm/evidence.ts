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
