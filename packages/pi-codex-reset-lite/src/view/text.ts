import { type News, type NewsStatus, selectNews } from "../news/index.ts";
import type { Source } from "../source/index.ts";
import { pointText, rangeText } from "./time.ts";

type State = Pick<Source, "saved" | "error">;

/** 连不上来源这么久以后，旧消息不再当真。 */
const STALE_MS = 6 * 60 * 60_000;
const POST_CHARS = 280;
const PAGE = "https://aihot.news/codex-reset";

const NOTES: Partial<Record<NewsStatus, string>> = {
	partial: "only some accounts are confirmed",
	"not confirmed": "the announced time has passed",
	"in progress": "an update was posted, but no start is confirmed",
};

function newsText(item: News, now: number): string {
	if (!item.from) return item.status;
	return `${item.status} ${rangeText(item.from, item.to, now)}`;
}

function rows({ saved }: State, now: number): [string, News][] {
	if (!saved) return [];
	const found: [string, News | undefined][] = [
		["reset", selectNews(saved.snapshot, "direct_reset", now)],
		["card", selectNews(saved.snapshot, "reset_credit", now)],
	];
	return found.filter((row): row is [string, News] => row[1] !== undefined);
}

/** 底栏一行。第一次检查完成前返回 undefined，不占位置。 */
export function statusText(state: State, now: number): string | undefined {
	const { saved, error } = state;
	if (error && (!saved || now - saved.checkedAt > STALE_MS))
		return "reset unavailable";
	if (!saved) return undefined;
	const items = rows(state, now);
	if (items.length === 0) return "reset no news";
	return items
		.map(([name, item]) => `${name} ${newsText(item, now)}`)
		.join(" · ");
}

function postLines({ post }: News): string[] {
	if (!post) return [];
	const chars = [...post.text];
	const text =
		chars.length > POST_CHARS
			? `${chars.slice(0, POST_CHARS).join("")}…`
			: post.text;
	return [text, post.url].filter(Boolean).map((line) => `  ${line}`);
}

export function detailsText(state: State, now: number): string {
	const { saved, error } = state;
	const lines = rows(state, now).flatMap(([name, item]) => {
		const note = item.estimated
			? "estimated by AIHOT, not an official time"
			: NOTES[item.status];
		const label = name === "card" ? "Reset card" : "Reset";
		return [
			`${label}: ${newsText(item, now)}${note ? ` (${note})` : ""}`,
			...postLines(item),
		];
	});
	if (saved && lines.length === 0) lines.push("No Codex reset news.");
	if (saved && !saved.snapshot.healthy)
		lines.push("AIHOT reports monitoring problems. News may be missing.");
	if (error) lines.push(`Check failed: ${error}`);
	const checked = saved ? `Checked ${pointText(saved.checkedAt, now)} · ` : "";
	lines.push(`${checked}Source: AIHOT ${PAGE}`);
	return lines.join("\n");
}
