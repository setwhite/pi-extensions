import type { RunMeta } from "pi-herdr-subagents-lite/protocol";
import {
	listRunMetas,
	readRunMeta,
	runDirOf,
} from "pi-herdr-subagents-lite/protocol";
import { CliError } from "./errors.ts";
import { isLive } from "./panes.ts";

function ambiguous(target: string, metas: RunMeta[]): CliError {
	const candidates = metas
		.map((meta) => `${meta.runKey} (${meta.status})`)
		.join(", ");
	return new CliError(
		"ambiguous_id",
		`"${target}" matches ${metas.length} runs: ${candidates}`,
	);
}

/** 同一 cwd 优先、活跃态优先；都不唯一就报 ambiguous_id，让调用方自己挑 runKey。 */
export function pick(
	target: string,
	metas: RunMeta[],
	cwd: string,
): RunMeta | undefined {
	const local = metas.filter(
		(meta) => meta.cwd === cwd && meta.status !== "cancelled",
	);
	if (local.length === 1) {
		return local[0];
	}
	if (local.length > 1) {
		const active = local.filter((meta) => isLive(meta.status));
		if (active.length === 1) {
			return active[0];
		}
		throw ambiguous(target, active.length > 1 ? active : local);
	}
	const live = metas.filter((meta) => meta.status !== "cancelled");
	if (live.length === 1) {
		return live[0];
	}
	if (live.length > 1) {
		throw ambiguous(target, live);
	}
	// 已停任务也要能 stop / inspect：最后才回退到含 cancelled 的记录。
	if (metas.length === 1) {
		return metas[0];
	}
	if (metas.length > 1) {
		throw ambiguous(target, metas);
	}
	return undefined;
}

/** <target> 先按 runKey 精确命中，再按短 id 在 listRunMetas 里挑。 */
export async function resolveTarget(
	runsDir: string,
	cwd: string,
	target: string,
): Promise<RunMeta> {
	const exact = await readRunMeta(runDirOf(runsDir, target));
	if (exact !== undefined) {
		return exact;
	}
	const metas = (await listRunMetas(runsDir)).filter(
		(meta) => meta.id === target,
	);
	const picked = pick(target, metas, cwd);
	if (picked === undefined) {
		throw new CliError("unknown_id", `no run matches "${target}"`);
	}
	return picked;
}
