import { describe, expect, it } from "vitest";
import { guidanceFromEnv } from "../../src/child/guidance.ts";

describe("child guidance env", () => {
	it("reads the serialized override", () => {
		expect(
			guidanceFromEnv(
				JSON.stringify({ description: "Ask me.", promptGuidelines: [] }),
			),
		).toEqual({ description: "Ask me.", promptGuidelines: [] });
	});

	it("drops fields with the wrong type", () => {
		expect(
			guidanceFromEnv('{"description":7,"promptGuidelines":"x"}'),
		).toBeUndefined();
		expect(
			guidanceFromEnv('{"description":"Ask me.","promptGuidelines":[1]}'),
		).toEqual({ description: "Ask me." });
	});

	it("treats a missing or broken value as no override", () => {
		expect(guidanceFromEnv(undefined)).toBeUndefined();
		expect(guidanceFromEnv("")).toBeUndefined();
		expect(guidanceFromEnv("{")).toBeUndefined();
		expect(guidanceFromEnv("[]")).toBeUndefined();
		expect(guidanceFromEnv("null")).toBeUndefined();
	});
});
