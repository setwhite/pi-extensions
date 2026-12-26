// 用例 3：子代理 working 时 steer，验证 esc 打断 -> idle -> 新 prompt 投递 -> 正常结算。
import { describe, expect, it } from "vitest";
import { hasModelCall } from "./evidence.ts";
import { useE2e } from "./fixture.ts";
import { waitFor } from "./process.ts";

describe("live: steer", () => {
	const e2e = useE2e();

	it("interrupts the running turn and settles on the new answer", async () => {
		const env = e2e();
		const id = `turning-${Date.now().toString(36)}`;
		const spawned = await env.service.spawn({
			id,
			cwd: env.project,
			objective:
				"从当前目录的 Pi 上游 CHANGELOG.md 查一下最近几个版本对所有平台的扩展兼容性有什么影响。按版本列出需要回归的功能，标明出处。只读，不联网。",
		});

		await waitFor(
			async () =>
				hasModelCall(spawned.sessionFile, "bash") &&
				(await env.paneStatus(spawned.paneId)) === "working",
			"real model to start the bash tool",
			180_000,
		);
		await expect(
			env.service.steer(
				id,
				"先别整理变更了。我只想在 Windows 复现我们 CI 的测试失败。看一下 .github/workflows 下实际跑测试的配置，告诉我 Windows runner 名称、Node 主版本和测试 worker 数上限，用原始环境变量名。",
			),
		).resolves.toEqual({
			id,
			status: "interrupting",
		});

		const envelope = await waitFor(
			() => env.envelopes().find((entry) => entry.id === id),
			"settled envelope",
			180_000,
		);

		console.log(`[e2e] steer -> ${envelope.status}: ${envelope.summary}`);
		expect(envelope.status).toBe("done");
		expect(envelope.summary).toContain("windows-latest");
		expect(envelope.summary).toMatch(/\b22\b/);
		expect(envelope.summary).toContain("VITEST_MAX_WORKERS");
		expect(envelope.summary).toMatch(
			/(?:worker[^\n]{0,30}\b2\b|\b2\b[^\n]{0,30}worker)/i,
		);
		expect(env.problems).toEqual([]);
	}, 240_000);
});
