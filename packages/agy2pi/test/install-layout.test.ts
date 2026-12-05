import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findPluginDir } from "../src/cli/install.ts";

const roots: string[] = [];

function tempRoot(prefix: string): string {
	const root = mkdtempSync(join(tmpdir(), prefix));
	roots.push(root);
	return root;
}

afterEach(() => {
	for (const root of roots.splice(0)) {
		rmSync(root, { recursive: true, force: true });
	}
});

describe("pluginDir 定位", () => {
	it("从 src/cli 与 dist 两种布局都找到包内插件", () => {
		const root = tempRoot("agy2pi-layout-");
		const expected = join(root, "plugins", "agy2pi-subagents");
		mkdirSync(expected, { recursive: true });
		writeFileSync(join(expected, "plugin.json"), '{"name":"agy2pi-subagents"}');

		expect(findPluginDir(join(root, "src", "cli"))).toBe(expected);
		expect(findPluginDir(join(root, "dist"))).toBe(expected);
	});

	it("找不到时报 read_failed", () => {
		const root = tempRoot("agy2pi-bare-");
		expect(() => findPluginDir(join(root, "nope"))).toThrow(
			/cannot find plugins/,
		);
	});
});
