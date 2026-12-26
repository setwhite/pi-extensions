// 用例 2：子代理调用 request_input 落盘，父侧按 seq 读出问题，并核对子进程 argv 与 env 透传。
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readChildResult } from "../../src/protocol/index.ts";
import { hasModelCall } from "./evidence.ts";
import { useE2e } from "./fixture.ts";
import { waitFor } from "./process.ts";

interface ProcessInfo {
	process_info: {
		foreground_processes: Array<{ argv?: string[] }>;
	};
}

describe("live: request-input", () => {
	const e2e = useE2e();

	it("surfaces the child's questions without a dialog", async () => {
		const env = e2e();
		const id = `asking-${Date.now().toString(36)}`;
		const spawned = await env.service.spawn({
			id,
			cwd: env.project,
			objective:
				"我在排查 GitHub Actions 的 Node 版本。先让我在 CI 和 Publish 两条流程里选一条，不要替我决定。选定后只读对应的工作流文件，告诉我文件名、运行系统和 Node 主版本，不改文件。",
		});

		// 真机上 herdr 只在 agent.get 里推进 managed agent 的启动状态：先轮询再 prompt，顺序不能反。
		const started = env.calls.indexOf("startAgent");
		const polled = env.calls.indexOf("getAgent");
		const prompted = env.calls.indexOf("prompt");
		expect(started).toBeGreaterThanOrEqual(0);
		expect(polled).toBeGreaterThan(started);
		expect(prompted).toBeGreaterThan(polled);

		const envelope = await waitFor(
			() => env.envelopes().find((entry) => entry.id === id),
			"needs_input envelope",
			180_000,
		);

		expect(envelope.status).toBe("needs_input");
		expect(hasModelCall(spawned.sessionFile, "request_input")).toBe(true);
		const question = JSON.stringify(envelope.questions);
		expect(question).toMatch(/\bCI\b/i);
		expect(question).toMatch(/Publish/i);

		// 目录名是 runKey，不是模型给的 id：产物在 runs/<runKey>，子会话在 sessions/<runKey>。
		const result = await readChildResult(spawned.runDir);
		expect(result?.state).toBe("needs_input");
		expect(result?.seq).toBeGreaterThanOrEqual(1);
		expect(spawned.runDir).toBe(join(env.runsDir, spawned.runKey));
		expect(existsSync(spawned.sessionFile)).toBe(true);
		expect(existsSync(join(env.runsDir, spawned.runKey, "session.jsonl"))).toBe(
			false,
		);

		// env 透传：只有拿到 PI_SUBAGENT_RUN_DIR，子进程才写得进这个目录；PI_SUBAGENT_DEPTH=1 才注册 request_input。
		expect(envelope.status).toBe("needs_input");

		const info = (await env.call("pane.process_info", {
			pane_id: spawned.paneId,
		})) as ProcessInfo;
		// 托管安装的进程名可能是 node。用本轮唯一的会话文件定位子进程。
		const processes = info.process_info.foreground_processes;
		const child = processes.find(({ argv }) =>
			argv?.includes(spawned.sessionFile),
		);
		expect(child, "no foreground process for this child session").toBeDefined();
		const argv = child?.argv ?? [];
		const sessionAt = argv.indexOf("--session");
		expect(sessionAt).toBeGreaterThanOrEqual(0);
		expect(argv[sessionAt + 1]).toBe(spawned.sessionFile);
		const excludeAt = argv.indexOf("--exclude-tools");
		expect(excludeAt).toBeGreaterThanOrEqual(0);
		expect(argv[excludeAt + 1]).toBe("ask");

		await env.service.steer(
			id,
			"先查发包这条。还有，认证用的是长期 token 还是 OIDC？",
		);
		const resumed = await waitFor(
			() =>
				env
					.envelopes()
					.find((entry) => entry.id === id && entry.seq !== envelope.seq),
			"answer after request_input",
		);
		expect(resumed.status).toBe("done");
		expect(resumed.seq).toBeGreaterThan(envelope.seq ?? 0);
		expect(hasModelCall(spawned.sessionFile, "bash")).toBe(true);
		expect(resumed.summary).toContain("npm-publish.yml");
		expect(resumed.summary).toMatch(/ubuntu-latest/i);
		expect(resumed.summary).toMatch(/\b24\b/);
		expect(resumed.summary).toMatch(/OIDC/i);
		expect(resumed.questions).toBeUndefined();
		expect(env.problems).toEqual([]);
	}, 240_000);
});
