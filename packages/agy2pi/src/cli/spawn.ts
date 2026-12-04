import { resolve } from "node:path";
import { listRunMetas } from "pi-herdr-subagents-lite/protocol";
import {
	ID_PATTERN,
	isActive,
	pruneAgedDirs,
} from "pi-herdr-subagents-lite/run";
import { listOf, parse, required, type SpawnCommand, source } from "./args.ts";
import { createControl } from "./control.ts";
import { printSettled } from "./envelope.ts";
import { CliError } from "./errors.ts";
import { isLive, paneAlive, paneIds } from "./panes.ts";
import type { Runtime } from "./runtime.ts";

export function parseSpawn(args: string[]): SpawnCommand {
	const { values } = parse(args, {
		id: { type: "string" },
		objective: { type: "string" },
		"objective-file": { type: "string" },
		"objective-stdin": { type: "boolean" },
		context: { type: "string" },
		"context-file": { type: "string" },
		cwd: { type: "string" },
		worktree: { type: "boolean" },
		tools: { type: "string" },
		skills: { type: "string" },
		model: { type: "string" },
		thinking: { type: "string" },
		"no-wait": { type: "boolean" },
	});
	const id = values.id;
	if (typeof id !== "string" || id === "") {
		throw new CliError("invalid_args", "spawn: --id is required");
	}
	const command: SpawnCommand = {
		name: "spawn",
		id,
		objective: required(
			source(values, "objective", "objective-stdin"),
			"--objective, --objective-file, --objective-stdin",
		),
		worktree: values.worktree === true,
		noWait: values["no-wait"] === true,
	};
	const context = source(values, "context");
	if (context !== undefined) {
		command.context = context;
	}
	if (typeof values.cwd === "string") {
		command.cwd = values.cwd;
	}
	const tools = listOf(values.tools);
	if (tools !== undefined) {
		command.tools = tools;
	}
	const skills = listOf(values.skills);
	if (skills !== undefined) {
		command.skills = skills;
	}
	if (typeof values.model === "string") {
		command.model = values.model;
	}
	if (typeof values.thinking === "string") {
		command.thinking = values.thinking;
	}
	return command;
}

export async function spawnCommand(
	runtime: Runtime,
	command: SpawnCommand,
): Promise<number> {
	if (!ID_PATTERN.test(command.id)) {
		throw new CliError(
			"invalid_id",
			`"${command.id}" must match ${ID_PATTERN.source}`,
		);
	}
	const objective = await runtime.text(command.objective, "--objective");
	const context =
		command.context === undefined
			? undefined
			: await runtime.text(command.context, "--context");
	const cwd = resolve(runtime.cwd, command.cwd ?? ".");
	const client = runtime.client();
	const { config } = runtime;
	await pruneAgedDirs(runtime.runsDir, config.runRetentionMs, runtime.now());
	await pruneAgedDirs(
		runtime.sessionsDir,
		config.runRetentionMs,
		runtime.now(),
	);
	const panes = paneIds(await client.listPanes());
	const metas = await listRunMetas(runtime.runsDir);
	// 僵尸记录不占槽：盘上还在跑、pane 却已经没了，属于被强杀的残留。
	const live = metas.filter(
		(meta) => !isActive(meta.status) || paneAlive(meta, panes),
	);
	const duplicate = live.find(
		(meta) => meta.cwd === cwd && meta.id === command.id && isLive(meta.status),
	);
	if (duplicate !== undefined) {
		throw new CliError(
			"duplicate_id",
			`"${command.id}" is already active here (runKey: ${duplicate.runKey})`,
		);
	}
	const slotted = live.filter((meta) => isActive(meta.status)).length;
	if (slotted >= config.maxConcurrent) {
		throw new CliError(
			"max_concurrent",
			`${config.maxConcurrent} runs are already active; wait or stop one`,
		);
	}
	const control = createControl(runtime, client);
	const spawned = await control.service.spawn({
		id: command.id,
		objective,
		context,
		cwd,
		worktree: command.worktree,
		tools: command.tools,
		skills: command.skills,
		model: command.model,
		thinking: command.thinking,
	});
	if (command.noWait) {
		runtime.io.out(`[subagent ${spawned.id}] running`);
		runtime.io.out(`runKey: ${spawned.runKey}`);
		return 0;
	}
	return printSettled(
		runtime.io,
		spawned.id,
		spawned.runKey,
		await control.settle(spawned.id),
	);
}
