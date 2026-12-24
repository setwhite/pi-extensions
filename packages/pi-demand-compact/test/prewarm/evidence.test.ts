import { describe, expect, it } from "vitest";
import { evidenceLine } from "../../src/prewarm/evidence.ts";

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
