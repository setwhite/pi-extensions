import { parseArgs } from "node:util";
import { CliError } from "./errors.ts";
import type { TextSource } from "./types.ts";

export interface SpawnCommand {
	name: "spawn";
	id: string;
	objective: TextSource;
	context?: TextSource;
	cwd?: string;
	worktree: boolean;
	tools?: string[];
	skills?: string[];
	model?: string;
	thinking?: string;
	noWait: boolean;
}

export interface SteerCommand {
	name: "steer";
	target: string;
	message: TextSource;
	noWait: boolean;
}

export interface WaitCommand {
	name: "wait";
	target: string;
}

export interface StopCommand {
	name: "stop";
	target: string;
	removeWorktree: boolean;
}

export interface InspectCommand {
	name: "inspect";
	target?: string;
	all: boolean;
	/** 仅无 target 时生效：带上已结束的历史记录。 */
	history: boolean;
}

export type InstallCommand = { name: "install-plugin"; workspace: boolean };

export type Command =
	| SpawnCommand
	| SteerCommand
	| WaitCommand
	| StopCommand
	| InspectCommand
	| InstallCommand;

export const USAGE = [
	"usage: agy2pi <spawn|steer|wait|inspect|stop|install-plugin> [options]",
	"  spawn --id <id> (--objective <text> | --objective-file <path> | --objective-stdin) [--no-wait]",
	"  steer <target> (--message <text> | --message-file <path> | --message-stdin) [--no-wait]",
	"  wait <target>",
	"  inspect [target] [--all] [--history]",
	"  stop <target> [--remove-worktree]",
	"  install-plugin [--workspace]",
].join("\n");

export type OptionSpec = { type: "string" | "boolean" };

export type Values = Record<string, string | boolean | undefined>;

/** 参数解析只用 node:util：不加 CLI 框架。 */
export function parse(
	args: string[],
	options: Record<string, OptionSpec>,
): { values: Values; positionals: string[] } {
	try {
		const parsed = parseArgs({
			args,
			options,
			allowPositionals: true,
			strict: true,
		});
		return { values: parsed.values as Values, positionals: parsed.positionals };
	} catch (error) {
		throw new CliError(
			"invalid_args",
			error instanceof Error ? error.message : String(error),
		);
	}
}

/** `--flag` / `--flag-file` / `--flag-stdin` 三选一；多传就报 invalid_args。 */
export function source(
	values: Values,
	flag: string,
	stdinFlag?: string,
): TextSource | undefined {
	const picked: Array<[string, TextSource]> = [];
	const text = values[flag];
	if (typeof text === "string") {
		picked.push([`--${flag}`, { kind: "text", value: text }]);
	}
	const file = values[`${flag}-file`];
	if (typeof file === "string") {
		picked.push([`--${flag}-file`, { kind: "file", path: file }]);
	}
	if (stdinFlag !== undefined && values[stdinFlag] === true) {
		picked.push([`--${stdinFlag}`, { kind: "stdin" }]);
	}
	if (picked.length <= 1) {
		return picked[0]?.[1];
	}
	throw new CliError(
		"invalid_args",
		`pass only one of ${picked.map(([name]) => name).join(", ")}`,
	);
}

export function required(
	value: TextSource | undefined,
	flags: string,
): TextSource {
	if (value === undefined) {
		throw new CliError("invalid_args", `one of ${flags} is required`);
	}
	return value;
}

export function target(positionals: string[], command: string): string {
	const value = positionals[0];
	if (value === undefined || value === "") {
		throw new CliError("invalid_args", `${command}: <target> is required`);
	}
	if (positionals.length > 1) {
		throw new CliError("invalid_args", `${command}: expected one <target>`);
	}
	return value;
}

/** 逗号分隔列表；空串与空项都当没传。 */
export function listOf(
	value: string | boolean | undefined,
): string[] | undefined {
	if (typeof value !== "string") {
		return undefined;
	}
	const items = value
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item !== "");
	return items.length === 0 ? undefined : items;
}
