import type { RunRecord } from "pi-herdr-subagents-lite/run";
import { isActive } from "pi-herdr-subagents-lite/run";
import { parse, required, type SteerCommand, source, target } from "./args.ts";
import { createControl } from "./control.ts";
import { printSettled } from "./envelope.ts";
import { CliError } from "./errors.ts";
import { recordOf, takeOver } from "./meta-record.ts";
import { resolveTarget } from "./resolve.ts";
import type { Runtime } from "./runtime.ts";

export function parseSteer(args: string[]): SteerCommand {
	const { values, positionals } = parse(args, {
		message: { type: "string" },
		"message-file": { type: "string" },
		"message-stdin": { type: "boolean" },
		"no-wait": { type: "boolean" },
	});
	return {
		name: "steer",
		target: target(positionals, "steer"),
		message: required(
			source(values, "message", "message-stdin"),
			"--message, --message-file, --message-stdin",
		),
		noWait: values["no-wait"] === true,
	};
}

export async function steerCommand(
	runtime: Runtime,
	command: SteerCommand,
): Promise<number> {
	const message = await runtime.text(command.message, "--message");
	const meta = await resolveTarget(
		runtime.runsDir,
		runtime.cwd,
		command.target,
	);
	if (meta.status === "starting") {
		throw new CliError(
			"not_ready",
			`"${meta.id}" is still starting; retry in a moment`,
		);
	}
	if (meta.status === "cancelled") {
		throw new CliError(
			"cancelled",
			`"${meta.id}" was stopped; spawn a new run instead`,
		);
	}
	const client = runtime.client();
	// 代次先写盘：旧的等待进程据此让位，后续打断与结算归本进程。
	const next = await takeOver(meta, {
		status: isActive(meta.status) ? "interrupting" : meta.status,
		updatedAt: runtime.now(),
	});
	if (next === undefined) {
		throw new CliError("not_ready", `"${meta.id}" changed concurrently; retry`);
	}
	// 内存里仍按 running 交给 Core：真正进入 interrupting 由 armInterrupt 负责。
	const record: RunRecord = {
		...recordOf(next),
		status: isActive(meta.status) ? "running" : next.status,
	};
	const control = createControl(runtime, client, [record]);
	const result = await control.service.steer(record.id, message);
	// 打断与投递由 watch 单循环驱动；--no-wait 只是不等下个回合结算。
	control.service.watch?.(result.id);
	if (command.noWait) {
		const delivered = await control.delivered(result.id);
		if (delivered === "superseded") {
			runtime.io.out(
				`[subagent ${result.id}] superseded (runKey: ${meta.runKey})`,
			);
			return 0;
		}
		if (delivered !== "sent") {
			// 投递前就结算（重开失败等）：打印信封退 0，别对着一个已经结束的 run 干等。
			return printSettled(runtime.io, meta.id, meta.runKey, delivered);
		}
		runtime.io.out(`[subagent ${result.id}] running`);
		runtime.io.out(`runKey: ${meta.runKey}`);
		return 0;
	}
	return printSettled(
		runtime.io,
		meta.id,
		meta.runKey,
		await control.settle(meta.id),
	);
}
