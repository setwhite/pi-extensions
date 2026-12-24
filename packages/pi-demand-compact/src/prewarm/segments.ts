import {
	DEFAULTS,
	PAGE_READ_MAX_BYTES,
	PAGE_READ_MAX_LINES,
} from "../config/index.ts";
import { type DirectoryGroup, renderGroupLines } from "../directory/index.ts";
import {
	type IndexLink,
	indexLinks,
	indexPathFor,
	pageNumbersIn,
	renderNavigation,
} from "../pages/index.ts";
import type { IndexFile, PrewarmJob } from "./types.ts";

// Pi read 默认 50 KiB / 2000 行；为最后的换行和工具包装留余量。
const FANOUT = 8;

function fits(text: string): boolean {
	return (
		Buffer.byteLength(text) + 1 <= PAGE_READ_MAX_BYTES &&
		text.split("\n").length <= PAGE_READ_MAX_LINES
	);
}

type Span = Pick<IndexLink, "from" | "to" | "count" | "topic">;

export function overview(parts: readonly (Span | DirectoryGroup)[]): Span {
	return {
		from: Math.min(
			...parts.map((part) => ("number" in part ? part.number : part.from)),
		),
		to: Math.max(
			...parts.map((part) => ("number" in part ? part.number : part.to)),
		),
		count: parts.reduce((n, part) => n + ("count" in part ? part.count : 1), 0),
		topic: parts[0]?.topic ?? "",
	};
}

export function sample(topic: string): string {
	return (
		Array.from(topic.trim().replace(/[\r\n]+/g, " "))
			.slice(0, DEFAULTS.index.maxPointerChars)
			.join("") || "…"
	);
}

type Source = { readonly flat?: string; readonly links: readonly IndexLink[] };

export function indexSource(path: string | undefined, content: string): Source {
	if (!path) return { flat: "", links: [] };
	const links = indexLinks(content);
	if (links) return { links };
	const numbers = pageNumbersIn(content);
	const topics = content.split(/\r?\n/).filter((line) => line.startsWith("- "));
	// 旧索引的首行只有主题，新索引在主题前放页路径。
	const firstTopic = topics[0]?.slice(2).replace(/^`[^`]+\.md` /, "");
	return {
		flat: content,
		links: [
			{
				path,
				depth: 0,
				count: topics.length,
				from: numbers.length ? Math.min(...numbers) : 0,
				to: numbers.length ? Math.max(...numbers) : 0,
				topic: sample(firstTopic ?? ""),
			},
		],
	};
}

export function planIndexes(
	job: PrewarmJob,
	number: number,
	source: Source,
	moved: readonly DirectoryGroup[],
): IndexFile[] {
	const target = job.target;
	const prompts = job.config.prompt;
	const links = [...source.links];
	const rows = moved.map((group) => ({
		group,
		text: renderGroupLines([group], prompts),
	}));
	if (source.flat !== undefined) {
		const content = [source.flat, ...rows.map((row) => row.text)]
			.filter(Boolean)
			.join("\n");
		if (fits(content)) return [{ target, number, content }];
	}

	// 平铺索引满后原地封存。替换导航入口时保留它所指向的待写子段。
	const pending = job.previous.pending?.indexes ?? [];
	const files = source.flat !== undefined ? [...pending] : pending.slice(0, -1);
	let next = number + 1;
	function stage(content: string): string {
		if (!fits(content)) throw new Error("archive index exceeds read limit");
		const id = next++;
		files.push({ target, number: id, content });
		return indexPathFor(target, id);
	}

	function seal(batch: typeof rows): void {
		const path = stage(batch.map((row) => row.text).join("\n"));
		const span = overview(batch.map((row) => row.group));
		links.push({ ...span, depth: 0, path, topic: sample(span.topic) });
		// 同层满八段才合并。只写导航，不重写已封存的正文。
		while (links.length >= FANOUT) {
			const tail = links.slice(-FANOUT);
			const depth = tail[0]?.depth;
			if (depth === undefined || tail.some((link) => link.depth !== depth))
				break;
			links.splice(-FANOUT, FANOUT, {
				...overview(tail),
				depth: depth + 1,
				path: stage(renderNavigation(tail)),
			});
		}
	}

	let batch: typeof rows = [];
	let bytes = 0;
	let lines = 0;
	for (const row of rows) {
		const { text } = row;
		const size = Buffer.byteLength(text) + 1;
		const length = text.split("\n").length;
		if (
			batch.length &&
			(bytes + size > PAGE_READ_MAX_BYTES ||
				lines + length > PAGE_READ_MAX_LINES)
		) {
			seal(batch);
			batch = [];
			bytes = 0;
			lines = 0;
		}
		batch.push(row);
		bytes += size;
		lines += length;
	}
	if (batch.length) seal(batch);
	const content = renderNavigation(links);
	if (!fits(content))
		throw new Error("archive index navigation exceeds read limit");
	files.push({ target, number, content });
	return files;
}
