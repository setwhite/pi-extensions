import { indexNumberOf, pad } from "./path.ts";

export type IndexLink = {
	readonly path: string;
	readonly depth: number;
	readonly from: number;
	readonly to: number;
	readonly count: number;
	readonly topic: string;
};

const HEADER = "# Compact index v1: ";
const ROW = /^- p(\d+)-p(\d+) · (\d+) groups · L(\d+) · `(.+)` · (.*)$/;

export function renderNavigation(links: readonly IndexLink[]): string {
	return [
		HEADER + links.length,
		...links.map(
			({ from, to, count, depth, path, topic }) =>
				`- p${pad(from)}-p${pad(to)} · ${count} groups · L${depth} · \`${path.replaceAll("\\", "/")}\` · ${topic.replaceAll("`", "'")}`,
		),
	].join("\n");
}

/** 只解析程序生成的导航；普通组行中的模型文字不作为下级索引路径。 */
export function indexLinks(content: string): IndexLink[] | undefined {
	if (!/^# (?:Compact|RAM) index/.test(content)) return undefined;
	const [header, ...lines] = content.trimEnd().split(/\r?\n/);
	if (
		!lines.length ||
		header?.replace(/^# RAM index/, "# Compact index") !== HEADER + lines.length
	)
		throw new Error("invalid archive index header");
	return lines.map((line) => {
		const match = ROW.exec(line);
		const path = match?.[5];
		if (!match || !path || indexNumberOf(path) === undefined)
			throw new Error("invalid archive index link");
		const from = Number(match[1]);
		const to = Number(match[2]);
		const count = Number(match[3]);
		const depth = Number(match[4]);
		if (![from, to, count, depth].every(Number.isSafeInteger) || from > to)
			throw new Error("invalid archive index range");
		return { from, to, count, depth, path, topic: match[6] ?? "" };
	});
}
