import { beforeEach, describe, expect, it } from "vitest";
import { resetGhProbeCache } from "../../../src/handlers/github/gh.ts";
import {
	githubHandler,
	parseGitHubUrl,
} from "../../../src/handlers/github/index.ts";
import type {
	GhExecResult,
	HandlerOutcome,
	HandlerSuccess,
} from "../../../src/handlers/types.ts";
import { baseContext, ghStub } from "../fixtures.ts";

// 可用性探测结论进程内缓存；不清就会让后续用例的 gh 调用少掉两次探测
beforeEach(() => resetGhProbeCache());

function ok(stdout: string): GhExecResult {
	return { ok: true, stdout, stderr: "" };
}

function asHandled(outcome: HandlerOutcome): HandlerSuccess {
	expect(outcome?.kind).toBe("handled");
	return outcome as HandlerSuccess;
}

/** 跑一次 handler，取它交给 gh 的 api 路径。 */
async function apiPath(url: string): Promise<string | undefined> {
	const stub = ghStub({ reply: () => ok("- Status: ahead") });
	asHandled(
		await githubHandler.run(new URL(url), baseContext({ execGh: stub.exec })),
	);
	return stub.calls[2]?.[1];
}

describe("github handler：compare 的 basehead 编码", () => {
	it("普通 ref 原样进 api 路径", async () => {
		expect(await apiPath("https://github.com/o/r/compare/main...dev")).toBe(
			"repos/o/r/compare/main...dev",
		);
	});

	it("两侧按 / 分段编码：# ? 空格与中文都要转义", async () => {
		expect(
			await apiPath(
				"https://github.com/o/r/compare/main...feat%2F%23tag%3Fa%20%E4%B8%AD%E6%96%87",
			),
		).toBe("repos/o/r/compare/main...feat/%23tag%3Fa%20%E4%B8%AD%E6%96%87");
	});

	it("两侧都含斜杠时按段转义，斜杠仍当路径分隔", async () => {
		expect(
			await apiPath(
				"https://github.com/o/r/compare/release%2F1.0...feat%2Fx%20y",
			),
		).toBe("repos/o/r/compare/release/1.0...feat/x%20y");
	});

	it("标题用解码后的 spec，便于阅读", async () => {
		const stub = ghStub({ reply: () => ok("- Status: ahead") });
		const result = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/compare/main...feat%2Fx"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(result.title).toBe("o/r main...feat/x");
	});
});

describe("parseGitHubUrl：compare 的路径穿越被拒", () => {
	it.each([
		// %2E%2E 绕过 URL 对 .. 的归一化，落到解析层仍是 .. 段
		"https://github.com/o/r/compare/main...feat%2F%2E%2E%2Fetc",
		"https://github.com/o/r/compare/%2E%2E...main",
		"https://github.com/o/r/compare/main..feat%2F%2E%2E",
		"https://github.com/o/r/compare/main...a%2F..%2Fb",
	])("%s", (url) => {
		expect(parseGitHubUrl(new URL(url))).toBeNull();
	});

	it("被拒的 compare URL 不走 gh，交给提取器链", async () => {
		const stub = ghStub();

		const outcome = await githubHandler.run(
			new URL("https://github.com/o/r/compare/main...feat%2F%2E%2E%2Fetc"),
			baseContext({ execGh: stub.exec }),
		);

		expect(outcome?.kind).toBe("skipped");
		expect(stub.calls).toEqual([]);
	});
});
