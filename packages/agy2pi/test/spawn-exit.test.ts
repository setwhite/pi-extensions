import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listRunMetas, readRunMeta } from "pi-herdr-subagents-lite/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { type FakeHerdr, startFakeHerdr } from "./support/herdr-server.ts";

const BIN = fileURLToPath(new URL("../src/bin.ts", import.meta.url));
const roots: string[] = [];

afterEach(async () => {
	for (const root of roots.splice(0)) {
		await rm(root, { recursive: true, force: true });
	}
});

async function waitFor<T>(
	fn: () => Promise<T | undefined> | T | undefined,
	label: string,
	timeoutMs = 20_000,
): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const value = await fn();
		if (value !== undefined) {
			return value;
		}
		if (Date.now() >= deadline) {
			throw new Error(`timeout after ${timeoutMs}ms: ${label}`);
		}
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

interface CliRun {
	code: number | null;
	stdout: string;
	stderr: string;
}

function runCli(env: NodeJS.ProcessEnv, cwd: string): Promise<CliRun> {
	return new Promise((resolve, reject) => {
		const child = spawn(
			process.execPath,
			[
				BIN,
				"spawn",
				"--id",
				"smoke",
				"--objective",
				"读 package.json 的 name 字段",
			],
			{ cwd, env, windowsHide: true },
		);
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.stderr.on("data", (chunk: string) => {
			stderr += chunk;
		});
		const timer = setTimeout(() => {
			child.kill();
			reject(new Error(`agy2pi did not exit; stdout=${stdout}`));
		}, 25_000);
		child.on("error", reject);
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({ code, stdout, stderr });
		});
	});
}

describe("agy2pi spawn in a real node process", () => {
	it("settles, prints the done envelope and exits 0", async () => {
		const root = await mkdtemp(join(tmpdir(), "agy2pi-spawn-"));
		roots.push(root);
		const agentDir = join(root, "agent");
		const project = join(root, "project");
		const runsDir = join(agentDir, "pi-herdr-subagents-lite", "runs");
		await mkdir(runsDir, { recursive: true });
		await mkdir(project, { recursive: true });
		const fake: FakeHerdr = await startFakeHerdr();
		const env: NodeJS.ProcessEnv = {
			...process.env,
			PI_CODING_AGENT_DIR: agentDir,
			HERDR_SOCKET_PATH: fake.endpoint,
		};
		delete env.HERDR_WORKSPACE_ID;
		try {
			const pending = runCli(env, project);
			await waitFor(
				() => (fake.prompts.length > 0 ? true : undefined),
				"first prompt",
			);
			const meta = await waitFor(async () => {
				const [first] = await listRunMetas(runsDir);
				return first;
			}, "run.json");
			await writeFile(
				join(meta.runDir, "result.json"),
				JSON.stringify({
					seq: 1,
					state: "turn_end",
					text: "package.json 的 name 字段是 pi-extensions。",
				}),
			);
			fake.respondWait("idle");
			const result = await pending;
			expect(result.stderr).not.toContain("unsettled top-level await");
			expect(result.stderr.trim()).toBe("");
			expect(result.code).toBe(0);
			expect(result.stdout).toContain("[subagent smoke] done");
			expect(result.stdout).toContain("pi-extensions");
			expect(fake.closedPanes).toHaveLength(1);
			const saved = await readRunMeta(meta.runDir);
			expect(saved?.status).toBe("done");
		} finally {
			await fake.close();
		}
	}, 40_000);
});
