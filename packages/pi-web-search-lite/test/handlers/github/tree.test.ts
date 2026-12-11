import { beforeEach, describe, expect, it } from "vitest";
import { resetGhProbeCache } from "../../../src/handlers/github/gh.ts";
import { githubHandler } from "../../../src/handlers/github/index.ts";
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

/** 整仓递归列表：根目录、子目录 src/、前缀相似的 srcs/ 与另一个目录。 */
const FULL_TREE = [
	"README.md",
	"package.json",
	"src/a.ts",
	"src/nested/c.ts",
	"srcs/other.ts",
	"test/x.ts",
].join("\n");

describe("github handler：tree 子目录", () => {
	it("子目录只渲染该目录下的条目，标题带子目录", async () => {
		const stub = ghStub({ reply: () => ok(FULL_TREE) });

		const result = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/tree/main/src"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(result.title).toBe("o/r@main/src");
		expect(result.content).toContain("src/a.ts");
		expect(result.content).toContain("src/nested/c.ts");
		// 前缀按目录边界算：src/ 不能匹配 srcs/
		expect(result.content).not.toContain("srcs/other.ts");
		expect(result.content).not.toContain("README.md");
		expect(result.content).not.toContain("test/x.ts");
	});

	it("递归列表里没有该目录时顺延，而不是返回空正文成功", async () => {
		const stub = ghStub({ reply: () => ok(FULL_TREE) });

		const result = await githubHandler.run(
			new URL("https://github.com/o/r/tree/main/missing"),
			baseContext({ execGh: stub.exec }),
		);

		expect(result).toMatchObject({
			kind: "skipped",
			reason: expect.stringContaining("no matching directory"),
		});
	});

	it("仓库根照旧渲染全部条目，标题不带子目录", async () => {
		const stub = ghStub({ reply: () => ok(FULL_TREE) });

		const result = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/tree/main"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(result.title).toBe("o/r@main");
		expect(result.content).toContain("README.md");
		expect(result.content).toContain("src/a.ts");
		expect(result.content).toContain("srcs/other.ts");
	});

	it("多级子目录同样只保留其下条目", async () => {
		const stub = ghStub({ reply: () => ok(FULL_TREE) });

		const result = asHandled(
			await githubHandler.run(
				new URL("https://github.com/o/r/tree/main/src/nested"),
				baseContext({ execGh: stub.exec }),
			),
		);

		expect(result.title).toBe("o/r@main/src/nested");
		expect(result.content).toContain("src/nested/c.ts");
		expect(result.content).not.toContain("src/a.ts");
	});
});
