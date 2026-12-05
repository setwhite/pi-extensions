import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type InstallCommand, parse } from "./args.ts";
import { CliError } from "./errors.ts";
import type { Runtime } from "./runtime.ts";
import type { CommandResult } from "./types.ts";

const NAME = "agy2pi-subagents";

/**
 * 包内插件目录。源码跑在 src/cli/，esbuild 打包后跑在 dist/，
 * 所以从本文件所在目录逐层向上找含 plugins/<name>/plugin.json 的包根。
 */
export function findPluginDir(from: string): string {
	let dir = from;
	for (let depth = 0; depth < 4; depth += 1) {
		const candidate = join(dir, "plugins", NAME);
		if (existsSync(join(candidate, "plugin.json"))) return candidate;
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	throw new CliError(
		"read_failed",
		`cannot find plugins/${NAME} above ${from}`,
	);
}

/** 入参是本文件所在目录：源码是 src/cli，打包后是 dist。 */
export function pluginDir(): string {
	return findPluginDir(dirname(fileURLToPath(import.meta.url)));
}

/** AGY 的工作区约定：插件放 .agents/plugins/<name>，由 AGY 自己发现。 */
export function workspacePluginDir(cwd: string): string {
	return join(cwd, ".agents", "plugins", NAME);
}

export function parseInstallPlugin(args: string[]): InstallCommand {
	const { values, positionals } = parse(args, {
		workspace: { type: "boolean" },
	});
	if (positionals.length > 0) {
		throw new CliError("invalid_args", "install-plugin takes no arguments");
	}
	return { name: "install-plugin", workspace: values.workspace === true };
}

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** 复制整份插件目录：先删再拷，重复执行不留旧文件。 */
function copyPlugin(source: string, dest: string): void {
	try {
		rmSync(dest, { recursive: true, force: true });
		cpSync(source, dest, { recursive: true });
	} catch (error) {
		throw new CliError(
			"write_failed",
			`cannot copy ${source} to ${dest}: ${message(error)}`,
		);
	}
}

/** agy 非 0 的细节：优先 stderr，其次 stdout，都没有才报退出码。 */
function detail(result: CommandResult): string {
	const text = result.stderr.trim() || result.stdout.trim();
	return text === "" ? `exit ${result.code}` : text;
}

function missing(error: unknown): boolean {
	return (error as { code?: unknown } | null)?.code === "ENOENT";
}

async function installGlobal(runtime: Runtime, source: string): Promise<void> {
	let result: CommandResult;
	try {
		result = await runtime.deps.runCommand({
			command: "agy",
			args: ["plugin", "install", source],
			cwd: runtime.cwd,
		});
	} catch (error) {
		if (missing(error)) {
			throw new CliError(
				"agy_missing",
				"agy is not on PATH; install Antigravity CLI first",
			);
		}
		throw new CliError(
			"install_failed",
			`agy plugin install: ${message(error)}`,
		);
	}
	if (result.code !== 0) {
		throw new CliError(
			"install_failed",
			`agy plugin install exited ${result.code}: ${detail(result)}`,
		);
	}
}

export async function installPluginCommand(
	runtime: Runtime,
	command: InstallCommand,
): Promise<number> {
	const source = pluginDir();
	const lines = [`plugin: ${NAME}`];
	if (command.workspace) {
		const dest = workspacePluginDir(runtime.cwd);
		copyPlugin(source, dest);
		lines.push("scope: workspace", `path: ${dest}`);
	} else {
		await installGlobal(runtime, source);
		lines.push("scope: global", `source: ${source}`);
	}
	for (const line of lines) {
		runtime.io.out(line);
	}
	return 0;
}
