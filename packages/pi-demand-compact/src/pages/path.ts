import { hash } from "node:crypto";
import { isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import type { PagePlan, PageWriteTarget } from "./types.ts";

export const SEGMENT_CHARS = 8;
export const TOOL_NAME_CHARS = 32;
export const SAFE_SEGMENT = /[^A-Za-z0-9._-]/g;
export const TOOLS_DIR = "tools";
const PAGE_NAME = String.raw`p(\d+)-t(\d+)-(\d+)-[0-9a-f]{8}\.md`;
const INDEX_NAME = String.raw`index-(\d{3,})\.md`;
const TOOL_HASH_FILE = String.raw`[0-9a-f]{8}\.md`;
const TOOL_REL = `(?:[0-9a-f]{16}/)?${TOOLS_DIR}/[A-Za-z0-9._-]{1,${TOOL_NAME_CHARS}}/${TOOL_HASH_FILE}`;

export const PAGE_FILE = new RegExp(`^${PAGE_NAME}$`);
export const INDEX_FILE = new RegExp(`^${INDEX_NAME}$`);
export const TOOL_FILE = new RegExp(`^${TOOL_HASH_FILE}$`);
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

export function toolDirectory(
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
): string {
	// UUIDv7 的前八位是时间前缀，清理工具文件必须按完整会话隔离。
	return join(sessionDirectory(target), toolOwner(target.sessionId), TOOLS_DIR);
}

function toolOwner(sessionId: string): string {
	return hash("sha256", sessionId).slice(0, 16);
}

/** 工具名进子目录前先白名单化，最多 32 字符。 */
export function safeToolName(raw: string): string {
	const replaced = raw.replaceAll(SAFE_SEGMENT, "_").slice(0, TOOL_NAME_CHARS);
	return replaced === "" || replaced === "." || replaced === ".."
		? "tool"
		: replaced;
}

/** 独立工具文件：<dir>/<session8>/<owner16>/tools/<toolName>/<hash8>.md。 */
export function toolPath(
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
	toolName: string,
	hash: string,
): string {
	return join(toolDirectory(target), safeToolName(toolName), `${hash}.md`);
}

export function toolRelPath(
	sessionId: string,
	toolName: string,
	hash: string,
): string {
	return `${toolOwner(sessionId)}/${TOOLS_DIR}/${safeToolName(toolName)}/${hash}.md`;
}

const TOOL_REL_ANYWHERE = new RegExp(TOOL_REL, "g");
const TOOL_REL_TAIL = new RegExp(`(?:^|/)(${TOOL_REL})$`);

/** 提取文本里出现过的独立工具相对路径（旧版无 owner16 前缀，tools/<toolName>/<hash8>.md）；兼容 JSON 转义反斜杠。 */
export function* toolRelPathsIn(text: string): Iterable<string> {
	const normalized = text.replace(/\\+/g, "/");
	for (const match of normalized.matchAll(TOOL_REL_ANYWHERE)) yield match[0];
}

/** 任意工具文件路径归一化成会话内相对键；非标准工具路径返回 undefined。 */
export function toolRelPathOf(path: string): string | undefined {
	const normalized = path.replace(/\\+/g, "/");
	return TOOL_REL_TAIL.exec(normalized)?.[1];
}

/** 仅用于回读统计。只匹配归档目录内的标准文件，不访问文件系统。 */
export function archiveReadKey(
	path: string,
	cwd: string,
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
): string | undefined {
	const local = relative(sessionDirectory(target), resolve(cwd, path));
	if (isAbsolute(local) || local.startsWith(`..${sep}`)) return;
	const key = local.split(sep).join("/");
	if (toolRelPathOf(key) === key) {
		return key.startsWith(`${TOOLS_DIR}/`) ||
			key.startsWith(`${toolOwner(target.sessionId)}/`)
			? key
			: undefined;
	}
	const [leaf, name, extra] = key.split("/");
	if (leaf && name && !extra && (PAGE_FILE.test(name) || INDEX_FILE.test(name)))
		return key;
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
