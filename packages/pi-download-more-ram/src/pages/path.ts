import { join } from "node:path";
import type { PagePlan, PageWriteTarget } from "./types.ts";

export const SEGMENT_CHARS = 8;
export const SAFE_SEGMENT = /[^A-Za-z0-9._-]/g;
export const PAGE_FILE = /^p(\d+)-t(\d+)-(\d+)-[0-9a-f]{8}\.md$/;
export const INDEX_FILE = /^index-(\d{3})\.md$/;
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

/** 目录搬运文件：<pages.dir>/<session8>/<leaf8>/index-<3 位序号>.md。 */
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
