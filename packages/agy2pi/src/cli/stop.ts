import type { RunRecord } from "pi-herdr-subagents-lite/run";
import { parse, type StopCommand, target } from "./args.ts";
import { createControl } from "./control.ts";
import { CliError } from "./errors.ts";
import { recordOf, takeOver } from "./meta-record.ts";
import { resolveTarget } from "./resolve.ts";
import type { Runtime } from "./runtime.ts";

export function parseStop(args: string[]): StopCommand {
	const { values, positionals } = parse(args, {
		"remove-worktree": { type: "boolean" },
	});
	return {
		name: "stop",
		target: target(positionals, "stop"),
		removeWorktree: values["remove-worktree"] === true,
	};
}

export async function stopCommand(
	runtime: Runtime,
	command: StopCommand,
): Promise<number> {
	const meta = await resolveTarget(
		runtime.runsDir,
		runtime.cwd,
		command.target,
	);
	const client = runtime.client();
	// 盘上先落 cancelled 并递增代次：还阻塞在 wait 的进程见到就让位。
	const next = await takeOver(meta, {
		status: "cancelled",
		updatedAt: runtime.now(),
	});
	if (next === undefined) {
		throw new CliError("not_ready", `"${meta.id}" changed concurrently; retry`);
	}
	// 内存里保留原状态：Core 看到「非 cancelled」才会去关 pane。
	const record: RunRecord = { ...recordOf(next), status: meta.status };
	const control = createControl(runtime, client, [record]);
	const result = await control.service.stop(record.id, {
		removeWorktree: command.removeWorktree,
	});
	runtime.io.out(`[subagent ${result.id}] cancelled`);
	runtime.io.out(`runKey: ${meta.runKey}`);
	runtime.io.out(`worktreeCleanup: ${result.worktreeCleanup}`);
	return 0;
}
