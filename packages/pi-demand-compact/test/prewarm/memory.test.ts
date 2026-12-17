import { describe, expect, it } from "vitest";
import { estimateTokens } from "../../src/pages/index.ts";
import { constraintsOf, workingMemory } from "../../src/prewarm/memory.ts";

const HEADER = "## Working state (summary; newer messages take precedence)";

describe("workingMemory parsing and priority", () => {
	it("accepts markdown lists, formatted labels and Chinese colons", () => {
		const result = workingMemory(
			[
				"- **Goal**：完成修复",
				"* `constraints`: 只读",
				"+ decisions: 保持签名",
				"1. progress：已复现",
				"2) next: 运行测试",
				"unknown: 忽略",
			].join("\r\n"),
			1024,
			undefined,
			undefined,
		);

		expect(result.overBudget).toBe(0);
		expect(result.memory).toContain("- goal: 完成修复");
		expect(result.memory).toContain("- constraints: 只读");
		expect(result.memory).toContain("- decisions: 保持签名");
		expect(result.memory).toContain("- progress: 已复现");
		expect(result.memory).toContain("- next: 运行测试");
		expect(result.memory).not.toContain("忽略");
	});

	it("keeps constraints and next, then reserves one fact for each secondary field", () => {
		const goals = Array.from(
			{ length: 40 },
			(_, index) => `goal: 目标${index} ${"目标细节".repeat(12)}`,
		);
		const decisions = Array.from(
			{ length: 40 },
			(_, index) => `decisions: 决策${index} ${"决策细节".repeat(12)}`,
		);
		const result = workingMemory(
			[
				"constraints: 不改公开接口",
				"next: 跑聚焦测试",
				...goals,
				...decisions,
				"progress: 关键进展已验证",
			].join("\n"),
			1024,
			undefined,
			undefined,
		);
		const memory = result.memory ?? "";

		expect(estimateTokens(memory)).toBeLessThanOrEqual(1024);
		expect(memory).toContain("- constraints: 不改公开接口");
		expect(memory).toContain("- next: 跑聚焦测试");
		expect(memory).toContain("- goal: 目标0");
		expect(memory).toContain("- decisions: 决策0");
		expect(memory).toContain("- progress: 关键进展已验证");
		expect(memory).not.toContain("目标39");
		expect(result.overBudget).toBeGreaterThan(0);
	});

	it("deduplicates the same fact across fields and repeated labels", () => {
		const result = workingMemory(
			[
				"progress: 同一结论",
				"goal: 同一结论",
				"goal: 同一结论",
				"constraints: 同一约束",
				"next: 同一约束",
				"decisions: 另一种结论",
			].join("\n"),
			1024,
			undefined,
			undefined,
		);
		const memory = result.memory ?? "";

		expect(memory.match(/同一结论/g)).toHaveLength(1);
		expect(memory.match(/同一约束/g)).toHaveLength(1);
		expect(memory).toContain("- goal: 同一结论");
		expect(memory).toContain("- constraints: 同一约束");
		expect(result.overBudget).toBe(0);
	});
});

describe("workingMemory budget and fallback", () => {
	it("skips whole overlong facts without truncating and counts budget losses", () => {
		const overlong = `progress: ${"很长的事实".repeat(100)}`;
		const result = workingMemory(
			[
				"constraints: 只读",
				overlong,
				"next: 验证",
				"goal: 唯一目标",
				"decisions: 唯一决策",
			].join("\n"),
			128,
			undefined,
			undefined,
		);
		const memory = result.memory ?? "";

		expect(estimateTokens(memory)).toBeLessThanOrEqual(128);
		expect(memory).toContain("- constraints: 只读");
		expect(memory).toContain("- next: 验证");
		expect(memory).toContain("- goal: 唯一目标");
		expect(memory).toContain("- decisions: 唯一决策");
		expect(memory).not.toContain("很长的事实");
		expect(result.overBudget).toBe(1);
	});

	it("reports all valid facts as over budget when none fit", () => {
		expect(
			workingMemory("goal: a\nprogress: b", 1, undefined, undefined),
		).toEqual({ memory: undefined, overBudget: 2 });
	});

	it("keeps memory disabled at budget zero", () => {
		expect(workingMemory("goal: a", 0, "old memory", "request")).toEqual({
			memory: undefined,
			overBudget: 0,
		});
	});

	it("does not carry old progress and drops stale facts with oN references", () => {
		const previous = [
			HEADER,
			"- goal: 旧目标",
			"- progress: 旧进展不应沿用",
			"- constraints: 见 o1 的输出",
			"- next: 继续 o2",
			"- decisions: 保留 o3-mini",
		].join("\n");
		const result = workingMemory("unknown: x", 1024, previous, "新的请求");
		const memory = result.memory ?? "";

		expect(memory).toContain("- goal: 旧目标");
		expect(memory).toContain("- decisions: 保留 o3-mini");
		expect(memory).not.toContain("旧进展不应沿用");
		expect(memory).not.toContain("见 o1");
		expect(memory).not.toContain("继续 o2");
		expect(result.overBudget).toBe(0);
	});

	it("falls back to the request when old memory has only progress", () => {
		const previous = `${HEADER}\n- progress: 旧进展`;
		const result = workingMemory("", 1024, previous, "继续实现");

		expect(result.memory).toContain("- request excerpt: 继续实现");
		expect(result.memory).not.toContain("旧进展");
		expect(result.overBudget).toBe(0);
	});
});

describe("temporary oN references", () => {
	it("does not reintroduce a temporary tool ID through the request fallback", () => {
		expect(
			workingMemory("", 1024, undefined, "检查 o4 原文").memory,
		).toBeUndefined();
	});
	it("drops whole facts containing temporary ids or ranges but keeps model names", () => {
		const result = workingMemory(
			[
				"constraints: 不发布",
				"constraints: 参考 o1-o3 的差异",
				"goal: 核对 o1 输出并确认",
				"decisions: 读取 o2~o4 范围",
				"progress: 合并 o5 到 o6 的结果",
				"progress: 采用 o3-mini 模型验证通过",
				"next: 检查 gpt-o1 与 audio2 兼容",
				"goal: 版本 o1.5 对齐",
			].join("\n"),
			1024,
			undefined,
			undefined,
		);
		const memory = result.memory ?? "";

		expect(memory).toContain("- constraints: 不发布");
		expect(memory).toContain("- progress: 采用 o3-mini 模型验证通过");
		expect(memory).toContain("- next: 检查 gpt-o1 与 audio2 兼容");
		expect(memory).toContain("- goal: 版本 o1.5 对齐");
		expect(memory).not.toContain("的差异");
		expect(memory).not.toContain("并确认");
		expect(memory).not.toContain("范围");
		expect(memory).not.toContain("的结果");
		expect(result.overBudget).toBe(0);
	});

	it("filters replayed constraints and tolerates markdown formatting", () => {
		const memory = [
			HEADER,
			"- constraints: 只读",
			"* **Constraints**：不要推送 o2 之外的引用",
			"1. constraints: 参考 o1-o3 差异",
			"- constraints: 使用 o3-mini 模型",
			"- constraints： 保留 gpt-o1 兼容",
			"- progress: 忽略",
		].join("\n");

		expect(constraintsOf(memory)).toEqual([
			"只读",
			"使用 o3-mini 模型",
			"保留 gpt-o1 兼容",
		]);
		expect(constraintsOf(undefined)).toEqual([]);
	});
});
