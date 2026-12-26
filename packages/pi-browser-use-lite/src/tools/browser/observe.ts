import { setTimeout as delay } from "node:timers/promises";
import type { ResolvedConfig } from "../../config/index.ts";
import type { Snapshot } from "../../format/index.ts";
import { BridgeError } from "../../protocol/index.ts";
import {
	clip,
	delta,
	exactLabel,
	notices,
	type Observation,
	PREVIEW_TEXT_CHARS,
	render,
	resolve,
	snapshotArgs,
} from "./page.ts";

// Never retry a gesture, a failed command or a changes snapshot. Only a
// successful observation without a match can trigger another read of the same tab.
async function settle(
	first: Snapshot,
	fetch: () => Promise<Snapshot>,
	signal: AbortSignal,
	matched: (snapshot: Snapshot) => boolean,
) {
	let current = first;
	for (const ms of [100, 200, 300, 400]) {
		if (!current?.mode || matched(current)) break;
		try {
			await delay(ms, undefined, { signal });
		} catch (error) {
			if (signal.aborted)
				throw new BridgeError("aborted", "stopped waiting for page");
			throw error;
		}
		current = await fetch();
		if (current.tabId !== first.tabId)
			throw new BridgeError("page_error", "target changed while waiting");
	}
	return current;
}

export function observations(
	fetch: (args: ReturnType<typeof snapshotArgs>) => Promise<Snapshot>,
	limits: ResolvedConfig["output"],
	signal: AbortSignal,
) {
	// Name the page: a miss is often a read of the wrong tab.
	async function pageNow(expectedTab?: number) {
		const snapshot = await fetch(
			snapshotArgs({ op: "read", value: "" }, limits, PREVIEW_TEXT_CHARS),
		);
		if (expectedTab !== undefined && snapshot.tabId !== expectedTab)
			throw new BridgeError("page_error", "target changed while waiting");
		return [
			`page now: ${clip(snapshot.title ?? "", 80)} ${clip(snapshot.url ?? "", 160)}`,
			render(snapshot, limits, { preview: true, overview: true }),
		].join("\n");
	}
	return {
		pageNow,
		locate(at?: string, optional = false) {
			return resolve(
				at,
				async (query = "", rows = false) => {
					const args = snapshotArgs(
						{ op: "read", value: query },
						limits,
						rows ? undefined : 0,
					);
					const first = await fetch(args);
					return query && !optional && !rows
						? settle(
								first,
								() => fetch(args),
								signal,
								(s) => s.elements?.some((el) => exactLabel(el, query)) ?? false,
							)
						: first;
				},
				optional,
			);
		},
		// A gesture already ran. Compare read-only snapshots, never replay it.
		// Enter can change the field immediately, before its response arrives.
		async afterAction(
			first: Snapshot,
			changed: Snapshot["changes"],
			submit: boolean,
			full: boolean,
			add: (text: string) => void,
		) {
			const initial = delta(changed);
			// Removal alone is not a response: a dialog closes before its result.
			const immediate = changed && (changed.added || changed.updated);
			if (!changed || (immediate && (!submit || notices(changed)?.length)))
				return full ? render(first, limits, { overview: true }) : initial;
			// 先保留已观察到的回执，后续读取可能只看见新控件，也可能失败。
			if (!full && changed.text) add(initial);
			const before = new Set(first.elements?.map((el) => el.ref));
			const args = snapshotArgs(
				{ op: "read", value: "" },
				limits,
				full ? undefined : 0,
			);
			const current = await settle(
				first,
				() => fetch(args),
				signal,
				(s) => s.elements?.some((el) => !before.has(el.ref)) ?? false,
			);
			if (full) return render(current, limits, { overview: true });
			const fresh = current.elements?.filter((el) => !before.has(el.ref));
			if (fresh?.length)
				return render({ mode: "refs", elements: fresh }, limits, {
					preview: true,
				});
			if (changed.text) return "";
			if (changed.added || changed.removed || changed.updated || changed.note)
				return initial;
			return "No visible response yet. Check before repeating the action.";
		},
		async observe(
			step: Observation,
			{
				inline,
				preview = false,
				waitForText = false,
				showPage = false,
			}: {
				inline?: Snapshot;
				preview?: boolean;
				waitForText?: boolean;
				/** On a miss, show what is there instead of costing another turn. */
				showPage?: boolean;
			} = {},
		) {
			const args = snapshotArgs(
				step,
				limits,
				preview ? PREVIEW_TEXT_CHARS : undefined,
			);
			let result = inline ?? (await fetch(args));
			if (
				waitForText &&
				inline &&
				step.op === "text" &&
				!step.value &&
				!step.offset
			)
				result = await settle(
					inline,
					() => fetch(args),
					signal,
					(s) => s.text !== inline.text || s.url !== inline.url,
				);
			if (
				step.op !== "changes" &&
				step.value &&
				!(step.op === "text" && step.offset)
			) {
				result = await settle(
					result,
					() => fetch(args),
					signal,
					(s) => !!(s.elements?.length || s.text),
				);
				// A miss is not evidence. Do not echo the search term in the result.
				if (!result?.elements?.length && !result?.text && result?.mode) {
					const hints =
						result.hints?.filter(
							(h) =>
								!h.startsWith("no element matched query") &&
								h !== "no matching text",
						) ?? [];
					return [
						"(no match)",
						...hints,
						...(showPage ? [await pageNow(result.tabId)] : []),
					].join("\n");
				}
			}
			return render(result, limits, {
				preview,
				overview: "overview" in args && !!args.overview,
				step,
			});
		},
	};
}
