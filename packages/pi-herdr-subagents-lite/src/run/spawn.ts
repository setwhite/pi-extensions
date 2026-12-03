import { childEnv, promptText, resolveCwd } from "./args.ts";
import { errorText, ToolError } from "./errors.ts";
import { closePaneOf, promptWhenReady } from "./pane.ts";
import { ensureDir, sessionDirOf } from "./paths.ts";
import { buildRecord } from "./record.ts";
import { checkStart, type RunStatus, type StartVerdict } from "./rules.ts";
import { type RunRecord, type RunState, slottedCount } from "./state.ts";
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

function startError(
	verdict: Exclude<StartVerdict, "ok">,
	id: string,
	state: RunState,
): ToolError {
	if (verdict === "invalid_id") {
		return new ToolError(
			"invalid_id",
			`"${id}" must match ^[a-z][a-z0-9_-]{0,31}$`,
		);
	}
	if (verdict === "duplicate_id") {
		return new ToolError(
			"duplicate_id",
			`a run named "${id}" already exists in this session`,
		);
	}
	return new ToolError(
		"max_concurrent",
		`${state.maxConcurrent} runs are already active; wait or stop one`,
	);
}

/** 建 worktree 后，在该 workspace 里另开一个带 env 的 pane，关掉原来的空 shell。 */
async function prepareWorktree(
	state: RunState,
	record: RunRecord,
): Promise<void> {
	const created = await state.client.createWorktree({
		cwd: record.cwd,
		label: record.id,
	});
	record.worktree = { workspaceId: created.workspaceId, path: created.path };
	const paneId = await state.client.splitPane({
		paneId: created.paneId,
		cwd: created.path,
		env: childEnv({ id: record.id, runDir: record.runDir }),
	});
	record.paneId = paneId;
	await state.client.closePane(created.paneId);
}

async function rollback(state: RunState, record: RunRecord): Promise<void> {
	record.status = "cancelled";
	await closePaneOf(state, record);
	if (record.worktree !== undefined) {
		const workspaceId = record.worktree.workspaceId;
		record.worktree = undefined;
		try {
			await state.client.removeWorktree(workspaceId);
		} catch (error) {
			state.onProblem(
				`${record.id}: worktree rollback failed: ${errorText(error)}`,
			);
		}
	}
	state.runs.delete(record.id);
}

export async function spawn(
	state: RunState,
	input: SpawnInput,
): Promise<Spawned> {
	const verdict = checkStart({
		id: input.id,
		existingIds: [...state.runs.keys()],
		slottedCount: slottedCount(state.runs.values()),
		maxConcurrent: state.maxConcurrent,
	});
	if (verdict !== "ok") {
		throw startError(verdict, input.id, state);
	}

	const record = buildRecord(state, {
		id: input.id,
		cwd: resolveCwd(input.cwd),
		tools: input.tools,
		skills: input.skills,
		model: input.model,
		thinking: input.thinking,
	});
	state.runs.set(record.id, record);
	// 每个 await 之后都复查：stop / closeChildren 可能正好落在建 pane、起 agent、投递这三步中间。
	const stopped = (): boolean => record.status === "cancelled" || state.stopped;

	try {
		await ensureDir(record.runDir);
		await ensureDir(sessionDirOf(state.sessionsDir, record.runKey));
		if (input.worktree === true) {
			await prepareWorktree(state, record);
		} else {
			record.paneId = await state.client.createTab({
				cwd: record.cwd,
				label: record.id,
				env: childEnv({ id: record.id, runDir: record.runDir }),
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
		await state.client.startAgent({
			name: record.id,
			paneId,
			args: record.args,
		});
		if (stopped()) {
			throw new SpawnStopped();
		}
		await promptWhenReady(
			state,
			paneId,
			promptText(input.objective, input.context),
			stopped,
		);
		if (stopped()) {
			throw new SpawnStopped();
		}
		record.status = "running";
		watch(state, record);
		const spawned: Spawned = {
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
		return spawned;
	} catch (error) {
		await rollback(state, record);
		if (error instanceof SpawnStopped) {
			throw new ToolError(
				"cancelled",
				`"${record.id}" was stopped before it started`,
			);
		}
		throw new ToolError("spawn_failed", errorText(error));
	}
}
