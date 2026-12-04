import type { PaneState } from "pi-herdr-subagents-lite/herdr";
import type { RunMeta, RunStatus } from "pi-herdr-subagents-lite/protocol";
import { isActive } from "pi-herdr-subagents-lite/run";

/** 活跃态含 needs_input：重名与目标定位按它算；槽位仍只看 isActive。 */
const LIVE: RunStatus[] = [
	"starting",
	"running",
	"interrupting",
	"needs_input",
];

export function isLive(status: RunStatus): boolean {
	return LIVE.includes(status);
}

export function paneIds(panes: PaneState[]): Set<string> {
	return new Set(panes.map((pane) => pane.paneId));
}

export function paneAlive(meta: RunMeta, panes: Set<string>): boolean {
	return meta.paneId !== undefined && panes.has(meta.paneId);
}

/** 盘上还在活跃态，pane 却已经不在 herdr 里：被强杀的残留，不占槽也不能再等。 */
export function paneMissing(
	meta: RunMeta,
	panes: Set<string> | undefined,
): boolean {
	return (
		panes !== undefined && isActive(meta.status) && !paneAlive(meta, panes)
	);
}
