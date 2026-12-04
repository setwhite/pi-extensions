import {
	listRunMetas,
	readChildResult,
} from "pi-herdr-subagents-lite/protocol";
import { type InspectCommand, parse, target } from "./args.ts";
import { paneMissing } from "./panes.ts";
import { resolveTarget } from "./resolve.ts";
import type { Runtime } from "./runtime.ts";
import { listLine, viewLines } from "./view.ts";

export function parseInspect(args: string[]): InspectCommand {
	const { values, positionals } = parse(args, { all: { type: "boolean" } });
	const command: InspectCommand = {
		name: "inspect",
		all: values.all === true,
	};
	if (positionals[0] !== undefined) {
		command.target = target(positionals, "inspect");
	}
	return command;
}

export async function inspectCommand(
	runtime: Runtime,
	command: InspectCommand,
): Promise<number> {
	const panes = await runtime.panes();
	if (command.target === undefined) {
		const metas = await listRunMetas(runtime.runsDir);
		const scoped =
			command.all === true
				? metas
				: metas.filter((meta) => meta.cwd === runtime.cwd);
		if (scoped.length === 0) {
			runtime.io.out("(no runs)");
			return 0;
		}
		for (const meta of scoped) {
			runtime.io.out(listLine(meta, paneMissing(meta, panes)));
		}
		return 0;
	}
	const meta = await resolveTarget(
		runtime.runsDir,
		runtime.cwd,
		command.target,
	);
	const result = await readChildResult(meta.runDir);
	for (const line of viewLines(meta, result, paneMissing(meta, panes))) {
		runtime.io.out(line);
	}
	return 0;
}
