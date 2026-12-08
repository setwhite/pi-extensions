const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

export interface RecordLimits {
	facts: number;
	open: number;
	done: number;
}

/** Map 单块硬上限：防止单块摘要膨胀。 */
export const CHUNK_LIMITS: RecordLimits = { facts: 12, open: 5, done: 5 };

/** Reduce 最终摘要硬上限。 */
export const REDUCE_LIMITS: RecordLimits = { facts: 25, open: 8, done: 8 };

export interface ModelReply {
	facts: string[];
	open: string[];
	done: string[];
}

/**
 * 模板结构：两个占位符换成通配，其余字面量原样转义，整行匹配。
 * 结构匹配而不是前缀匹配——模型以模板动词开头写正常事实（Run the migration twice）
 * 不会被误删，抄写指针的整行才会被丢掉。指针只由程序产出。
 */
export function pointerShape(template: string): (line: string) => boolean {
	const pattern = template
		.replace(REGEX_SPECIAL, "\\$&")
		.replaceAll("\\{topic\\}", ".*")
		.replaceAll("\\{path\\}", ".+");
	const shape = new RegExp(`^${pattern}$`);
	return (line) => shape.test(line.trim());
}

type Section = "facts" | "open" | "done" | "ignore";

function sectionOf(line: string): Section | undefined {
	if (line.startsWith("- ") || line.startsWith("* ")) return undefined;
	const heading = /^#+\s+(.+)$/.exec(line);
	const label = heading
		? heading[1]?.trim()
		: /^\*{0,2}([A-Za-z][A-Za-z ]{0,30})\*{0,2}:\s*$/.exec(line)?.[1]?.trim();
	if (label === undefined) return undefined;
	const key = label.replace(/[*:\s]+$/g, "").toLowerCase();
	if (key === "facts" || key === "open" || key === "done") return key;
	return "ignore";
}

/** 解析 facts / open / done 三栏：按上限截断，并过滤所有栏中模型抄写的指针行。 */
export function parseCompletion(
	text: string,
	isPointer: (line: string) => boolean,
	limits: RecordLimits = CHUNK_LIMITS,
): ModelReply {
	const reply: ModelReply = { facts: [], open: [], done: [] };
	let section: Section = "facts";
	for (const raw of text.split("\n")) {
		const line = raw.trim();
		if (line === "") continue;
		const next = sectionOf(line);
		if (next !== undefined) {
			section = next;
			continue;
		}
		if (section === "ignore") continue;
		if (!line.startsWith("- ") && !line.startsWith("* ")) continue;
		const item = line.slice(2).trim();
		if (item === "" || isPointer(item)) continue;
		const bucket = reply[section];
		if (bucket.length < limits[section]) bucket.push(item);
	}
	return reply;
}
