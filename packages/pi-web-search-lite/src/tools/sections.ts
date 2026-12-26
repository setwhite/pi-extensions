import type { InlineLimits } from "./result.ts";

const HEADING = /^ {0,3}#{1,6}[ \t]+\S/;

/** 只识别独占一行的 Markdown 标题。围栏中的示例不参与导航或定位。 */
export function* headings(text: string) {
	let number = 0;
	let fence: string | undefined;
	for (const line of text.matchAll(/[^\n]*(?:\n|$)/g)) {
		number++;
		const value = line[0].replace(/\r?\n$/, "");
		const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(value);
		if (marker?.[1]) {
			const run = marker[1];
			if (!fence) fence = run;
			else if (run.startsWith(fence) && !marker[2]?.trim()) fence = undefined;
			continue;
		}
		if (!fence && HEADING.test(value)) {
			yield { number, index: line.index, value };
		}
	}
}

/** 只为确实可以用 read 续读的长页生成导航。行号包含落盘的来源头。 */
export function outline(
	body: string,
	lineOffset: number,
	limits: InlineLimits,
) {
	if (limits.maxLines < 4 || limits.maxBytes <= 0) return;
	// 只多一屏时，顺序续读就能到末尾，不为目录牺牲首屏正文。
	if (
		Buffer.byteLength(body) <= 2 * limits.maxBytes &&
		body.split("\n", 2 * limits.maxLines + 1).length <= 2 * limits.maxLines
	)
		return;
	const budget = Math.min(8192, limits.maxBytes);
	const intro: string[] = [];
	let bytes = 0;
	for (const line of body.matchAll(/[^\n]*(?:\n|$)/g)) {
		const cost = Buffer.byteLength(line[0]);
		if (intro.length >= 16 || bytes + cost > Math.min(1200, budget / 3)) break;
		intro.push(line[0]);
		bytes += cost;
	}
	// 标题下没有正文时只留目录项，避免让读者以为这一节已经读过。
	while (intro.length) {
		const last = intro.at(-1) ?? "";
		if (last.trim() && !HEADING.test(last)) break;
		intro.pop();
	}
	const prefix = intro.join("");
	const label =
		"[... output truncated: headings in saved file (line | title). Use read with offset and limit.]";
	let room = budget - Buffer.byteLength(prefix + label);
	const rows: string[] = [];
	for (const { number, value } of headings(body)) {
		const row = `\n${number + lineOffset} | ${value.trim()}`;
		const cost = Buffer.byteLength(row);
		if (cost > room || rows.length + intro.length + 1 >= limits.maxLines) {
			// 目录放不全时不能把看不见的尾部伪装成不存在。
			return;
		}
		rows.push(row);
		room -= cost;
	}
	if (rows.length < 3) return;
	return prefix + label + rows.join("");
}
