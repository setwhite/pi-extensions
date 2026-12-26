import { ensureDir, sessionDirOf } from "../protocol/index.ts";
import { errorText, startError, ToolError } from "./errors.ts";
import { prepareWorktree, rollback } from "./launch.ts";
import { promptWhenReady } from "./pane.ts";
import { buildRecord } from "./record.ts";
import { checkStart, type RunStatus } from "./rules.ts";
import { startAgentWhenReady } from "./start.ts";
import { persist, type RunState, slottedCount, transition } from "./state.ts";
import { promptText, resolveCwd } from "./task.ts";
import { watch } from "./watch.ts";

export interface SpawnInput {
	id: string;
	objective: string;
	context?: string;
	cwd?: string;
	worktree?: boolean;
	tools?: string[];
	skills?: string[];
	model?: string;
	thinking?: string;
}

export interface Spawned {
	id: string;
	runKey: string;
	status: RunStatus;
	paneId: string;
	sessionFile: string;
	runDir: string;
	worktree?: string;
}

/** spawn 被 stop / closeChildren / 会话收尾取消：按取消上报，不混进 spawn_failed。 */
class SpawnStopped extends Error {}

export async function spawn(
	state: RunState,
	input: SpawnInput,
): Promise<Spawned> {
	if (state.stopped) throw new ToolError("cancelled", "session has ended");
	const verdict = checkStart({
		id: input.id,
		existingIds: [...state.runs.keys()],
		slottedCount: slottedCount(state.runs.values()),
		maxConcurrent: state.maxConcurrent,
	});
	if (verdict !== "ok") {
		throw startError(verdict, input.id, state.maxConcurrent);
	}

	const record = buildRecord(state, {
		id: input.id,
		cwd: resolveCwd(input.cwd, state.cwd),
		tools: input.tools,
		skills: input.skills,
		model: input.model,
		thinking: input.thinking,
	});
	state.runs.set(record.id, record);
	let prompted = false;
	let unconfirmed: ToolError | undefined;
	let spawned: Spawned;
	// 每个 await 之后都复查：stop / closeChildren 可能正好落在建 pane、起 agent、投递这三步中间。
	const stopped = (): boolean => record.status === "cancelled" || state.stopped;

	try {
		await Promise.all([
			ensureDir(record.runDir),
			ensureDir(sessionDirOf(state.sessionsDir, record.runKey)),
		]);
		if (stopped()) throw new SpawnStopped();
		if (input.worktree === true) {
			await prepareWorktree(state, record);
		} else {
			record.paneId = await state.client.createTab({
				cwd: record.cwd,
				label: record.id,
				env: record.env,
				workspaceId: state.workspaceId,
			});
		}
		if (stopped()) {
			throw new SpawnStopped();
		}
		const paneId = record.paneId;
		if (paneId === undefined) {
			throw new Error("no pane was created");
		}
		await startAgentWhenReady(
			state,
			{ name: record.id, paneId, args: record.args, kind: record.kind },
			stopped,
		);
		if (stopped()) {
			throw new SpawnStopped();
		}
		unconfirmed = await promptWhenReady(
			state,
			paneId,
			promptText(input.objective, input.context),
			stopped,
		);
		prompted = true;
		if (stopped()) throw new SpawnStopped();
		transition(record, "running");
		// 盘上先有 running，别的进程才可能接手；watch 之前必须写完。
		const owned = await persist(state, record);
		if (stopped()) throw new SpawnStopped();
		if (owned) watch(state, record);
		spawned = {
			id: record.id,
			runKey: record.runKey,
			status: "running",
			paneId,
			sessionFile: record.sessionFile,
			runDir: record.runDir,
		};
		if (record.worktree !== undefined) {
			spawned.worktree = record.worktree.path;
		}
	} catch (error) {
		await rollback(state, record, prompted);
		if (error instanceof SpawnStopped) {
			throw new ToolError(
				"cancelled",
				`"${record.id}" was stopped before it started`,
			);
		}
		if (unconfirmed)
			throw new ToolError(
				unconfirmed.code,
				`${unconfirmed.message} Tracking failed: ${errorText(error)}`,
			);
		throw new ToolError("spawn_failed", errorText(error));
	}
	if (unconfirmed) throw unconfirmed;
	return spawned;
}
