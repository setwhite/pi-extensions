import { describe, expect, it } from "vitest";
import { renderEnvelope } from "../src/cli/envelope.ts";

/** SKILL 的「Output」段落描述了行序；这里把它钉成断言，改顺序先改测试。 */
describe("envelope line order", () => {
	it("prints status, runKey, error, summary, questions, paths, truncation", () => {
		const text = renderEnvelope({
			id: "alpha",
			status: "failed",
			runKey: "1796463455247-r1msspcy-alpha",
			seq: 2,
			errorKind: "rate_limited",
			summary: "429 too many requests",
			questions: [
				{
					question: "Drop the flag?",
					context: "src/cli/flags.ts",
					options: ["yes", "no"],
				},
			],
			paths: { worktree: "/tmp/wt", output: "/tmp/out.md" },
			truncated: true,
		});
		const lines = text.split("\n");
		expect(lines).toEqual([
			"[subagent alpha] failed",
			"runKey: 1796463455247-r1msspcy-alpha",
			"error: rate_limited (rate limited; do not retry blindly)",
			"429 too many requests",
			"? Drop the flag? (src/cli/flags.ts) [yes | no]",
			"worktree: /tmp/wt",
			"full text: /tmp/out.md",
			"(summary truncated; the full text is in the file above)",
		]);
	});

	it("omits optional lines instead of printing empty labels", () => {
		const text = renderEnvelope({ id: "alpha", status: "done", paths: {} });
		expect(text).toBe("[subagent alpha] done");
	});
});
