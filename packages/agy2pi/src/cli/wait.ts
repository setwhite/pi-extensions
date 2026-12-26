import { readChildResult, readRunMeta } from "pi-herdr-subagents-lite/protocol";
import { isActive } from "pi-herdr-subagents-lite/run";
import { parse, target, type WaitCommand } from "./args.ts";
import { createControl } from "./control.ts";
import { envelopeOf, printSettled, renderEnvelope } from "./envelope.ts";
import { recordOf, takeOver } from "./meta-record.ts";
import { paneAlive, paneIds } from "./panes.ts";
import { resolveTarget } from "./resolve.ts";
import type { Runtime } from "./runtime.ts";

export function parseWait(args: string[]): WaitCommand {
	const { positionals } = parse(args, {});
	return { name: "wait", target: target(positionals, "wait") };
}

export async function waitCommand(
	runtime: Runtime,
	command: WaitCommand,
): Promise<number> {
	const meta = await resolveTarget(
		runtime.runsDir,
		runtime.cwd,
		command.target,
	);
	const limit = runtime.config.summaryMaxChars;
	if (!isActive(meta.status)) {
		// 终态任务只读盘：不连 herdr、不重开 pane、不挂 waitAgent。
		const result = await readChildResult(meta.runDir);
		runtime.io.out(renderEnvelope(envelopeOf(meta, result, limit)));
		return 0;
	}
	const client = runtime.client();
	const panes = paneIds(await client.listPanes());
	if (!paneAlive(meta, panes)) {
		// pane 已经没了：如实落 failed，别让调用方挂到超时。
		const failed = await takeOver(meta, {
			status: "failed",
			updatedAt: runtime.now(),
		});
		if (failed === undefined) {
			const current = await readRunMeta(meta.runDir);
			if (current !== undefined && !isActive(current.status)) {
				const result = await readChildResult(current.runDir);
				runtime.io.out(renderEnvelope(envelopeOf(current, result, limit)));
				return 0;
			}
			return printSettled(runtime.io, meta.id, meta.runKey, "superseded");
		}
		const result = await readChildResult(meta.runDir);
		runtime.io.out(renderEnvelope(envelopeOf(failed, result, limit)));
		return 0;
	}
	const next = await takeOver(meta, { updatedAt: runtime.now() });
	if (next === undefined) {
		return printSettled(runtime.io, meta.id, meta.runKey, "superseded");
	}
	const control = createControl(runtime, client, [recordOf(next)]);
	return printSettled(
		runtime.io,
		meta.id,
		meta.runKey,
		await control.settle(meta.id),
	);
}
