import type { ArchivedPage } from "../cold-page/index.ts";

/** 指针上限：一轮一条，超出只报个数，摘要不随轮数线性膨胀。 */
export const PAGE_POINTER_LIMIT = 8;

/** 把模板的两个占位符换成调用方给的值：{path} 只认冷页落盘路径。 */
export function renderReference(
	template: string,
	topic: string,
	path: string,
): string {
	return template.replaceAll("{topic}", topic).replaceAll("{path}", path);
}

/**
 * `## Pages` 段：目录一行加每轮一条指针。
 * 指针只由这里按落盘结果渲染，模型写不出路径，摘要模块也不再维护它。
 */
export function renderPages(
	pages: readonly ArchivedPage[],
	directory: string,
	template: string,
): string[] {
	const lines = ["## Pages", `Pages directory: ${directory}`];
	const turns = pages.filter((page) => page.kind === "turn");
	for (const page of turns.slice(0, PAGE_POINTER_LIMIT)) {
		lines.push(renderReference(template, page.topic, page.path));
	}
	const rest = turns.length - PAGE_POINTER_LIMIT;
	if (rest > 0) {
		lines.push(`${rest} more page${rest === 1 ? "" : "s"} in ${directory}`);
	}
	return lines;
}
