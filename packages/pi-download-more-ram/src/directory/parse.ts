import { chars, firstLine, slash, truncate } from "./text.ts";
import type {
	DirectoryGroup,
	DirectoryPointer,
	PageRef,
	ParsedDirectory,
} from "./types.ts";

const HEADER = /^p(\d+)(?:-(?:p)?(\d+))?\s+(\S.*)$/;
const POINTER = /^>\s*(.+)\s+->\s+(\S+)\s*$/;
const PAGE_REF = /^p?(\d+)(?:-(?:p)?(\d+))?$/;

/**
 * 只认 p<span> 与 p<span>-p<span> 两种页引用。整组任何一个字段不合格就整组丢弃，
 * 全空时用首页的任务行兜底，保证目录至少有一个入口。
 */
export function parseDirectory(
	text: string,
	pages: readonly PageRef[],
	maxPointerChars: number,
): ParsedDirectory {
	const pageMap = new Map(pages.map((page) => [page.number, page]));
	const groups: DirectoryGroup[] = [];
	let dropped = 0;
	let current: MutableGroup | undefined;

	const flush = (): void => {
		if (current === undefined) return;
		if (current.valid && current.pointers.length > 0) {
			groups.push({
				from: current.from,
				to: current.to,
				topic: current.topic,
				pointers: current.pointers,
			});
		} else {
			dropped += 1;
		}
		current = undefined;
	};

	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (line === "") continue;

		const header = HEADER.exec(line);
		if (header !== null) {
			flush();
			const from = Number(header[1]);
			const to = header[2] === undefined ? from : Number(header[2]);
			const topic = header[3]?.trim() ?? "";
			current = {
				from,
				to,
				topic,
				pointers: [],
				valid:
					from <= to &&
					pageMap.has(from) &&
					pageMap.has(to) &&
					topic !== "" &&
					chars(topic) <= maxPointerChars,
			};
			continue;
		}

		if (current === undefined) continue;
		if (!line.startsWith(">")) continue;

		const pointer = POINTER.exec(line);
		const ref = pointer === null ? undefined : pageRef(pointer[2] ?? "");
		const when = pointer?.[1]?.trim() ?? "";
		const page = ref === undefined ? undefined : pageMap.get(ref.from);
		if (
			pointer === null ||
			ref === undefined ||
			page === undefined ||
			!pageMap.has(ref.to) ||
			when === "" ||
			chars(when) > maxPointerChars
		) {
			current.valid = false;
			continue;
		}
		current.pointers.push({ when, path: slash(page.path) });
	}
	flush();

	if (groups.length > 0) return { groups, dropped };
	const fallback = fallbackGroup(pages, maxPointerChars);
	return fallback === undefined
		? { groups: [], dropped }
		: { groups: [fallback], dropped };
}

type MutableGroup = {
	from: number;
	to: number;
	topic: string;
	pointers: DirectoryPointer[];
	valid: boolean;
};

function fallbackGroup(
	pages: readonly PageRef[],
	maxPointerChars: number,
): DirectoryGroup | undefined {
	const first = [...pages].sort((left, right) => left.number - right.number)[0];
	if (first === undefined) return undefined;
	const task = firstLine(first.task);
	const topic = truncate(task === "" ? "工具结果" : task, maxPointerChars);
	return {
		from: first.number,
		to: first.number,
		topic,
		pointers: [{ when: topic, path: slash(first.path) }],
	};
}

export function pageRef(
	token: string,
): { from: number; to: number } | undefined {
	const matched = PAGE_REF.exec(token.trim());
	if (matched === null) return undefined;
	const from = Number(matched[1]);
	const to = matched[2] === undefined ? from : Number(matched[2]);
	return from <= to ? { from, to } : undefined;
}
