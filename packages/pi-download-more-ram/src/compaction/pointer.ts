import type { ArchivedPage } from "../cold-page/index.ts";

/** 指针上限：一轮一条，超出只报个数，摘要不随轮数线性膨胀。 */
export const PAGE_POINTER_LIMIT = 8;

const PLACEHOLDER = /\{topic\}|\{path\}/g;

/**
 * 把文件路径格式化为 CommonMark 安全的行内代码：统一转正斜杠并用反引号包裹。
 * 这样 Windows 下的 `\.pi` 不会触发 CommonMark 转义，含空格路径也保持完整。
 */
export function formatPath(path: string): string {
	const normalized = path.replaceAll("\\", "/");
	const longest = Math.max(
		0,
		...[...normalized.matchAll(/`+/g)].map((match) => match[0].length),
	);
	const fence = "`".repeat(longest + 1);
	const pad = normalized.startsWith("`") || normalized.endsWith("`") ? " " : "";
	return `${fence}${pad}${normalized}${pad}${fence}`;
}

/**
 * 把模板的两个占位符换成调用方给的值：{path} 统一转正斜杠并包反引号。
 * 单趟函数式替换：防止 `$&`/`$1` 展开，也防止 topic 中的 `{path}` 被二次替换。
 */
export function renderReference(
	template: string,
	topic: string,
	path: string,
): string {
	const formattedPath = formatPath(path);
	return template.replace(PLACEHOLDER, (token) =>
		token === "{topic}" ? topic : formattedPath,
	);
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
	const formattedDir = formatPath(directory);
	const lines = ["## Pages", `Pages directory: ${formattedDir}`];
	const turns = pages.filter((page) => page.kind === "turn");
	for (const page of turns.slice(0, PAGE_POINTER_LIMIT)) {
		lines.push(renderReference(template, page.topic, page.path));
	}
	const rest = turns.length - PAGE_POINTER_LIMIT;
	if (rest > 0) {
		lines.push(`${rest} more page${rest === 1 ? "" : "s"} in ${formattedDir}`);
	}
	return lines;
}
