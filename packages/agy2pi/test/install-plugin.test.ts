import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { pluginDir, workspacePluginDir } from "../src/cli/install.ts";
import { cleanupCli, cliEnv } from "./support/cli-env.ts";
import { commandFake } from "./support/command.ts";

/** 包内插件目录：测试按包布局算一遍，防止 install.ts 抄错相对层级。 */
const PACKAGED = fileURLToPath(
	new URL("../plugins/agy2pi-subagents", import.meta.url),
);

afterEach(async () => {
	await cleanupCli();
});

describe("install-plugin", () => {
	it("installs the packaged plugin globally through agy", async () => {
		const env = cliEnv();

		expect(await env.run(["install-plugin"])).toBe(0);

		const source = pluginDir();
		expect(source).toBe(PACKAGED);
		expect(existsSync(join(source, "plugin.json"))).toBe(true);
		expect(env.command.calls).toEqual([
			{ command: "agy", args: ["plugin", "install", source], cwd: env.cwd },
		]);
		expect(env.out).toEqual([
			"plugin: agy2pi-subagents",
			"scope: global",
			`source: ${source}`,
		]);
	});

	it("repeats the global install unchanged: agy replaces the existing one", async () => {
		const env = cliEnv();

		expect(await env.run(["install-plugin"])).toBe(0);
		expect(await env.run(["install-plugin"])).toBe(0);

		expect(env.command.calls).toHaveLength(2);
		expect(env.command.calls[0]).toEqual(env.command.calls[1]);
	});

	it("copies the plugin into .agents/plugins with --workspace", async () => {
		const env = cliEnv();
		const dest = workspacePluginDir(env.cwd);
		expect(dest).toBe(join(env.cwd, ".agents", "plugins", "agy2pi-subagents"));

		expect(await env.run(["install-plugin", "--workspace"])).toBe(0);

		expect(env.command.calls).toEqual([]);
		const manifest = JSON.parse(
			readFileSync(join(dest, "plugin.json"), "utf8"),
		);
		expect(manifest.name).toBe("agy2pi-subagents");
		expect(existsSync(join(dest, "skills", "agy2pi", "SKILL.md"))).toBe(true);
		expect(existsSync(join(dest, "rules", "AGENTS.md"))).toBe(true);
		expect(env.out).toEqual([
			"plugin: agy2pi-subagents",
			"scope: workspace",
			`path: ${dest}`,
		]);
	});

	it("overwrites a stale workspace copy instead of merging it", async () => {
		const env = cliEnv();
		const dest = workspacePluginDir(env.cwd);

		expect(await env.run(["install-plugin", "--workspace"])).toBe(0);
		const stale = join(dest, "rules", "stale.md");
		writeFileSync(stale, "旧版本残留");
		expect(await env.run(["install-plugin", "--workspace"])).toBe(0);
		expect(existsSync(stale)).toBe(false);
		expect(existsSync(join(dest, "plugin.json"))).toBe(true);
	});

	it("works outside a herdr pane: no HERDR_SOCKET_PATH needed", async () => {
		const env = cliEnv({ socket: null });

		expect(await env.run(["install-plugin"])).toBe(0);
		expect(env.err).toEqual([]);
	});

	it("reports agy_missing and exits 1 when agy is not on PATH", async () => {
		const env = cliEnv({
			command: {
				calls: [],
				runCommand: () =>
					Promise.reject(
						Object.assign(new Error("spawn agy ENOENT"), { code: "ENOENT" }),
					),
			},
		});

		expect(await env.run(["install-plugin"])).toBe(1);
		expect(env.err.join("\n")).toContain("agy_missing");
		expect(env.out).toEqual([]);
	});

	it("reports install_failed and exits 1 when agy exits non-zero", async () => {
		const env = cliEnv({
			command: commandFake({ code: 2, stderr: "target is not a directory" }),
		});

		expect(await env.run(["install-plugin"])).toBe(1);
		const stderr = env.err.join("\n");
		expect(stderr).toContain("install_failed");
		expect(stderr).toContain("target is not a directory");
		expect(env.out).toEqual([]);
	});

	it("rejects extra arguments and unknown flags", async () => {
		const env = cliEnv();

		expect(await env.run(["install-plugin", "extra"])).toBe(1);
		expect(env.err.join("\n")).toContain("invalid_args");

		env.err.length = 0;
		expect(await env.run(["install-plugin", "--nope"])).toBe(1);
		expect(env.err.join("\n")).toContain("invalid_args");
		expect(env.command.calls).toEqual([]);
	});
});
