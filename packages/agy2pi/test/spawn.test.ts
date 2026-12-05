import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { listRunMetas, readRunMeta } from "pi-herdr-subagents-lite/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanupCli, cliEnv } from "./support/cli-env.ts";
import { writeResult } from "./support/result.ts";

afterEach(async () => {
	await cleanupCli();
});

async function objectiveFile(root: string, text: string): Promise<string> {
	const dir = join(root, "texts");
	await mkdir(dir, { recursive: true });
	const file = join(dir, "objective.md");
	await writeFile(file, text);
	return file;
}

describe("spawn", () => {
	it("writes run.json before running and settles with a clean envelope", async () => {
		const env = cliEnv();
		const run = env.run([
			"spawn",
			"--id",
			"alpha",
			"--objective",
			"修复登录",
			"--worktree",
		]);

		await vi.waitFor(() => expect(env.fake.pendingWaits()).toBe(1));
		const [meta] = await listRunMetas(env.runsDir);
		expect(meta?.status).toBe("running");
		expect(meta?.paneId).toBeDefined();

		await writeResult(meta?.runDir ?? "", {
			seq: 1,
			state: "turn_end",
			text: "已修复 src/login.ts",
		});
		env.fake.resolveWait("idle");

		expect(env.err).toEqual([]);
		expect(await run).toBe(0);
		const settled = await readRunMeta(meta?.runDir ?? "");
		expect(settled?.status).toBe("done");
		const stdout = env.out.join("\n");
		expect(stdout).toContain("[subagent alpha] done");
		expect(stdout).toContain(`runKey: ${meta?.runKey}`);
		expect(stdout).toContain("已修复 src/login.ts");
		expect(stdout).toContain(
			`full text: ${join(meta?.runDir ?? "", "output-1.md")}`,
		);
		expect(stdout).toContain("worktree: /tmp/wt");
		expect(stdout).not.toContain("session.jsonl");
		expect(stdout).not.toContain("runDir");
		// 不直接断言 "w9"：runKey 的短随机串可能恰好含它，断言会偶发失败。
		expect(stdout).not.toContain("workspaceId");
		expect(stdout).not.toContain("w9:p");
	});

	it("returns at once with --no-wait and still records a running pane", async () => {
		const env = cliEnv();

		const code = await env.run([
			"spawn",
			"--id",
			"beta",
			"--objective",
			"跑一下测试",
			"--no-wait",
		]);

		expect(env.err).toEqual([]);
		expect(code).toBe(0);
		const [meta] = await listRunMetas(env.runsDir);
		expect(meta?.status).toBe("running");
		const stdout = env.out.join("\n");
		expect(stdout).toContain("[subagent beta] running");
		expect(stdout).toContain(`runKey: ${meta?.runKey}`);
	});

	it("reads multi-line text from a file or stdin and keeps argv minimal", async () => {
		const env = cliEnv();
		const file = await objectiveFile(env.root, "第一行\n第二行");

		await env.run([
			"spawn",
			"--id",
			"gamma",
			"--objective-file",
			file,
			"--no-wait",
		]);
		env.stdin.text = "标准输入第一行\n标准输入第二行";
		await env.run(["spawn", "--id", "delta", "--objective-stdin", "--no-wait"]);

		const prompts = env.fake.prompts.join("\n");
		expect(prompts).toContain("第一行\n第二行");
		expect(prompts).toContain("标准输入第一行\n标准输入第二行");
		const args = env.fake.agents[0]?.args ?? [];
		expect(args).not.toContain("--model");
		expect(args).not.toContain("--thinking");
		const index = args.indexOf("--exclude-tools");
		expect(args[index + 1]).toBe("ask");
		expect(env.fake.agents[0]?.kind).toBe("pi");
	});
});
