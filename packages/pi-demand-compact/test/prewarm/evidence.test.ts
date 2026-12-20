import { describe, expect, it } from "vitest";
import type { PageEntry } from "../../src/pages/index.ts";
import { evidenceLine, pageEvidence } from "../../src/prewarm/evidence.ts";

describe("evidenceLine", () => {
	it("looks past codemode wrappers without exposing filtered output", () => {
		const output = (body: string) =>
			`Script completed\nWall time 1.0 seconds\nOutput:\n  <console_output>  \n${body}\n</console_output>`;
		expect(evidenceLine(output("测试失败：401"), 80)).toBe("测试失败：401");
		expect(evidenceLine(output("API_KEY=private"), 80)).toBeUndefined();
	});

	it("keeps inline tags and ordinary markup", () => {
		for (const line of ["输出 <console_output> 片段", "<div>正文</div>"]) {
			expect(evidenceLine(line, 80)).toBe(line);
		}
	});
});

describe("pageEvidence", () => {
	function topic(entries: PageEntry[], request?: string) {
		return pageEvidence(
			{
				number: 1,
				from: 1,
				to: entries.length,
				task: "旧任务",
				turns: [{ entries }],
				tokens: 20,
				bytes: 80,
			},
			60,
			request,
		);
	}

	it("prefers a test result to setup output and later file listings", () => {
		const entries = [
			{
				index: 1,
				role: "bash",
				content: "Scope: 8 projects\nTests  13 passed (13)",
			},
			{ index: 2, role: "codemode", content: "index.ts" },
		];
		expect(topic(entries)).toBe("Tests  13 passed (13)");
		expect(
			topic([
				...entries,
				{ index: 3, role: "assistant", content: "仅单元测试通过" },
			]),
		).toBe("仅单元测试通过");
	});

	it("does not report an older pass when a newer failure exceeds the budget", () => {
		const latest = `Tests  1 failed${" | 10 passed".repeat(4)}`;
		expect(
			topic([
				{ index: 1, role: "bash", content: "Tests  10 passed" },
				{ index: 2, role: "bash", content: latest, tool: "pnpm test" },
			]),
		).toBe("pnpm test");
	});

	it("prefers a local request or source location to a bare version", () => {
		const entries = [
			{
				index: 1,
				role: "codemode",
				content: "src/main.ts:42:export function run() {",
			},
			{ index: 2, role: "codemode", content: "1.10.0" },
		];
		expect(topic(entries)).toBe(entries[0]?.content);
		expect(topic(entries, "检查卸载提示")).toBe("检查卸载提示");
	});

	it("does not mine archived, filtered or split text for results", () => {
		const content = "Tests  9 failed";
		expect(
			topic([
				{ index: 1, role: "bash", content, sourceBounds: ["start"] },
				{ index: 2, role: "bash", content, part: 2 },
				{
					index: 3,
					role: "bash",
					content: "safe\nTests  2 passed password=private",
				},
				{
					index: 4,
					role: "bash",
					content: `-----BEGIN PRIVATE KEY-----\n${content}`,
				},
			]),
		).toBe("safe");
	});
});
