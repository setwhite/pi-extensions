import { describe, expect, it } from "vitest";
import { estimateTokens } from "../../src/extension/branch.ts";

describe("estimateTokens", () => {
	it("estimates four ASCII characters per token", () => {
		expect(estimateTokens("abcd")).toBe(1);
		expect(estimateTokens("x".repeat(400))).toBe(100);
	});

	it("estimates one token per CJK character", () => {
		expect(estimateTokens("测试一下")).toBe(4);
	});

	it("mixes both scripts", () => {
		expect(estimateTokens("测试abcd")).toBe(3);
	});

	it("counts an empty text as zero", () => {
		expect(estimateTokens("")).toBe(0);
	});
});
