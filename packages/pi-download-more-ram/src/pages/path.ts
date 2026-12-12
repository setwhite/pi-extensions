import { join, win32 } from "node:path";
import type { PagePlan, PageWriteTarget } from "./types.ts";

export const SEGMENT_CHARS = 8;
export const SAFE_SEGMENT = /[^A-Za-z0-9._-]/g;
const PAGE_NAME = String.raw`p(\d+)-t(\d+)-(\d+)-[0-9a-f]{8}\.md`;
const INDEX_NAME = String.raw`index-(\d{3,})\.md`;

export const PAGE_FILE = new RegExp(`^${PAGE_NAME}$`);
export const INDEX_FILE = new RegExp(`^${INDEX_NAME}$`);
export const NEXT_PAGE_FILE = ".next-page";

/** 页文件路径：<dir>/<sessionId 前 8 位>/<分支叶子 id 前 8 位>/p<序号>-t<from>-<to>-<指纹>.md。 */
export function pagePath(
	page: PagePlan,
	target: PageWriteTarget,
	fingerprint: string,
): string {
	const directory = join(
		target.dir,
		segment(target.sessionId),
		segment(target.branchLeafId),
	);
	return join(
		directory,
		`p${pad(page.number)}-t${page.from}-${page.to}-${fingerprint}.md`,
	);
}

export function sessionDirectory(
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
): string {
	return join(target.dir, segment(target.sessionId));
}

/** 目录搬运文件：<pages.dir>/<session8>/<leaf8>/index-<序号>.md，序号至少补到 3 位。 */
export function indexPathFor(
	target: Pick<PageWriteTarget, "dir" | "sessionId" | "branchLeafId">,
	number: number,
): string {
	return join(
		target.dir,
		segment(target.sessionId),
		segment(target.branchLeafId),
		`index-${pad(number)}.md`,
	);
}

const PAGE_NAME_ANYWHERE = new RegExp(PAGE_NAME, "g");

export function* pageNamesIn(text: string): Iterable<string> {
	for (const match of text.matchAll(PAGE_NAME_ANYWHERE)) yield match[0];
}

/** index 文件正文里出现过的页号，按出现顺序。 */
export function pageNumbersIn(text: string): number[] {
	return [...text.matchAll(PAGE_NAME_ANYWHERE)]
		.flatMap((matched) =>
			matched[1] === undefined ? [] : [Number(matched[1])],
		)
		.filter(Number.isSafeInteger);
}

/** 按两种路径分隔符提取 index 文件名；只解析标准 index 名。 */
export function indexNumberOf(path: string): number | undefined {
	const matched = INDEX_FILE.exec(win32.basename(path));
	return matched?.[1] === undefined ? undefined : Number(matched[1]);
}

/** 会话与分支 id 进路径前先白名单化，再取前 8 位，守住 Windows 路径与目录穿越。 */
export function segment(raw: string): string {
	const replaced = raw.replaceAll(SAFE_SEGMENT, "_").slice(0, SEGMENT_CHARS);
	return replaced === "" || replaced === "." || replaced === ".."
		? "default"
		: replaced;
}

export function pad(number: number): string {
	return String(number).padStart(3, "0");
}
