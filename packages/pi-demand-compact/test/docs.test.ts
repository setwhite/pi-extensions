import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/config/index.ts";

function configBlocks(name: string): unknown[] {
	const text = readFileSync(
		new URL(`../${name}`, import.meta.url),
		"utf8",
	).replaceAll("\r\n", "\n");
	return [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((match) =>
		JSON.parse(match[1] ?? ""),
	);
}

describe("README config defaults", () => {
	it("keeps both language examples in sync with DEFAULTS", () => {
		expect(configBlocks("README.md")).toEqual([DEFAULTS]);
		expect(configBlocks("README.zh-CN.md")).toEqual([DEFAULTS]);
	});
});
