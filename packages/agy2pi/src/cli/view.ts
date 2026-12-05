import type { ChildResult, RunMeta } from "pi-herdr-subagents-lite/protocol";

/** inspect 列表行：一条记录一行，长等方要一眼看出哪个还在跑。 */
export function listLine(meta: RunMeta, gone: boolean): string {
	const note = gone ? " (pane gone)" : "";
	return `[subagent ${meta.id}] ${meta.status}${note} (runKey: ${meta.runKey}, cwd: ${meta.cwd})`;
}

/** 历史视图截断提示：别让人以为只剩这些记录。 */
export function historyOverflowLine(shown: number, total: number): string {
	return `(showing ${shown} of ${total})`;
}

/** inspect 单条视图：只露白名单字段，不给 sessionFile 与 runDir。 */
export function viewLines(
	meta: RunMeta,
	result: ChildResult | undefined,
	gone: boolean,
): string[] {
	const note = gone ? " (pane gone)" : "";
	const lines = [
		`[subagent ${meta.id}] ${meta.status}${note}`,
		`runKey: ${meta.runKey}`,
		`cwd: ${meta.cwd}`,
	];
	if (meta.worktree !== undefined) {
		lines.push(`worktree: ${meta.worktree.path}`);
	}
	if (result?.output !== undefined) {
		lines.push(`full text: ${result.output}`);
	}
	return lines;
}
