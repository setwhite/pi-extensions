import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Markdown } from "@earendil-works/pi-tui";

/** 默认上限下一轮最多 4 题 × 6 选项 = 24 段 preview；缓存装得下全量，改宽度时才淘汰。 */
export const MARKDOWN_CACHE_LIMIT = 24;

/**
 * 按 (text, width) 缓存 Markdown 渲染结果，上限 `limit` 条。命中直接复用，
 * 并把该键挪到 Map 的尾部——插入序就是最近使用序；超上限从队首淘汰最久未用的。
 */
function markdownCache(
	limit: number,
	build: (text: string, width: number) => readonly string[],
): (text: string, width: number) => readonly string[] {
	const entries = new Map<string, readonly string[]>();
	return (text, width) => {
		const key = `${width}:${text}`;
		const cached = entries.get(key);
		if (cached !== undefined) {
			entries.delete(key);
			entries.set(key, cached);
			return cached;
		}
		const lines = build(text, width);
		entries.set(key, lines);
		if (entries.size > limit) {
			const oldest = entries.keys().next();
			if (!oldest.done) entries.delete(oldest.value);
		}
		return lines;
	};
}

export function createMarkdownCache(
	limit = MARKDOWN_CACHE_LIMIT,
): (text: string, width: number) => readonly string[] {
	return markdownCache(limit, (text, width) =>
		new Markdown(text, 0, 0, getMarkdownTheme()).render(width),
	);
}
