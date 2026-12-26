// 用例 1：子代理运行中途关掉它的 pane，实测 agent.wait 的真实返回与 run 的兜底判定。
import { describe, expect, it } from "vitest";
import { hasModelCall } from "./evidence.ts";
import { useE2e } from "./fixture.ts";
import { waitFor } from "./process.ts";

describe("live: pane-close", () => {
	const e2e = useE2e();

	it("fails the run and keeps the herdr error code", async () => {
		const env = e2e();
		const id = `closing-${Date.now().toString(36)}`;
		const spawned = await env.service.spawn({
			id,
			cwd: env.project,
			objective:
				"只读核对当前目录下的 Pi 上游 CHANGELOG.md。我们准备从 1.8 升到 1.12，逐个版本梳理可能影响 Windows 上扩展加载、工具调用、会话恢复的变化，给出版本、证据行号和建议验证步骤，不要改文件。",
		});

		await waitFor(
			async () =>
				hasModelCall(spawned.sessionFile, "bash") &&
				(await env.paneStatus(spawned.paneId)) === "working",
			"real model to start the bash tool",
			180_000,
		);
		await env.client.closePane(spawned.paneId);
		const envelope = await waitFor(
			() => env.envelopes().find((entry) => entry.id === id),
			"failure envelope",
			180_000,
		);

		expect(envelope.status).toBe("failed");
		expect(envelope.summary ?? "").toMatch(/pane or agent went away/);
		// 两个错误码都可能出现，取决于 close 落在 wait 在途还是下一条请求。
		expect(envelope.summary ?? "").toMatch(/agent_not_(running|found)/);
		console.log(`[e2e] pane close -> run summary: ${envelope.summary}`);
		expect(env.problems.join(" ")).toContain(`${id}: pane or agent went away`);
	}, 240_000);
});
