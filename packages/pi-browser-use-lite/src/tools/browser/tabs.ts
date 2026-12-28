import type { TabInfo } from "../../format/index.ts";
import { BridgeError } from "../../protocol/index.ts";
import { clip } from "./page.ts";
import type { Batch } from "./run.ts";
import { isTravel, type Step } from "./steps.ts";

export function tabLine(tab: TabInfo, list = false) {
	return [
		tab.id,
		list && tab.active && "[active]",
		clip(tab.title ?? "", 80),
		clip(tab.url ?? "", 160),
	]
		.filter(Boolean)
		.join(" ");
}
function matchTab(tabs: TabInfo[], value: string) {
	const query = value.toLowerCase().trim();
	const matches = tabs.filter((t) =>
		/^\d+$/.test(query)
			? String(t.id) === query
			: [t.title, t.url].some((s) => s?.toLowerCase().includes(query)),
	);
	const [tab] = matches;
	if (tab && matches.length === 1) return tab;
	throw new BridgeError(
		matches.length ? "tab_ambiguous" : "tab_not_found",
		[
			clip(value, 80),
			...(matches.length ? matches : tabs)
				.slice(0, 5)
				.map((tab) => tabLine(tab)),
		].join("\n"),
	);
}

type TabStep = Extract<Step, { op: "open" | "go" | "tabs" | "use" | "close" }>;
export async function tabs(batch: Batch, step: TabStep) {
	const {
		send,
		session: { target, config },
		add,
	} = batch;
	const load = config.timing.navigateTimeoutMs;
	const tabList = () =>
		send<{ tabs: TabInfo[]; targetId?: number }>("tab.list");

	const showTab = (tab: TabInfo & { loading?: boolean }) => {
		target.set(tab.id);
		if (step.op !== "open" || step.value) batch.arrive();
		const redundant =
			(step.op === "open" || step.op === "go") && tab.url === step.value;
		add(tabLine(redundant ? { ...tab, url: undefined } : tab));
		if (tab.loading) add("still loading; showing what is there");
	};

	switch (step.op) {
		case "open":
		case "go": {
			const tab =
				step.op === "open"
					? await send<TabInfo>(
							"tab.new",
							{ url: step.value || undefined, timeoutMs: load },
							load + 2000,
						)
					: isTravel(step.value)
						? await send<TabInfo>(
								"page.history",
								{ to: step.value, timeoutMs: load },
								load + 2000,
							)
						: await send<TabInfo>(
								"page.navigate",
								{ url: step.value, timeoutMs: load },
								load + 2000,
							);
			showTab(tab);
			break;
		}
		case "tabs": {
			const { tabs, targetId } = await tabList();
			add(
				tabs
					.map((tab) => (tab.id === targetId ? "*" : "") + tabLine(tab, true))
					.join("\n") || "no tabs",
			);
			break;
		}
		case "use":
		case "close": {
			const { id } = matchTab((await tabList()).tabs, step.value);
			if (step.op === "use")
				showTab(await send<TabInfo>("tab.activate", { tabId: id }));
			else {
				await send("tab.close", { tabId: id });
				if (target.get() === id) target.clear();
				add(`closed ${id}`);
			}
			break;
		}
	}
}
