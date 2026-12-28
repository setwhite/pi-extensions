import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULTS, loadConfig } from "../src/config/index.ts";

function withConfig(
	content: unknown,
	fn: (dir: string, configPath: string) => void,
) {
	const dir = mkdtempSync(join(tmpdir(), "pi-demand-compact-config-"));
	try {
		const configPath = join(dir, "config.json");
		writeFileSync(
			configPath,
			typeof content === "string" ? content : JSON.stringify(content),
			"utf8",
		);
		fn(dir, configPath);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("config", () => {
	it("returns defaults when the file is missing", () => {
		const dir = mkdtempSync(join(tmpdir(), "pi-demand-compact-config-"));
		try {
			expect(loadConfig({ configPath: join(dir, "missing.json") })).toEqual(
				DEFAULTS,
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("loads overrides and resolves a relative archive dir", () => {
		withConfig(
			{
				watermark: {
					threshold: "60%",
					enabled: false,
					reserveTokens: 4096,
					models: {
						"provider/model": { threshold: 8192, reserveTokens: 1024 },
					},
				},
				archive: {
					dir: "tmp-archive",
					stripThinking: false,
					retentionDays: 7,
				},
				retain: { userTokens: 256, userTotalTokens: 512 },
				compaction: { takeoverAuto: false, takeoverCompact: true },
				ui: { notices: false },
			},
			(_dir, configPath) => {
				const config = loadConfig({ configPath });
				expect(config.archive.dir).toBe(join(process.cwd(), "tmp-archive"));
				expect(isAbsolute(config.archive.dir)).toBe(true);
				expect(config.archive.stripThinking).toBe(false);
				expect(config.archive.retentionDays).toBe(7);
				expect(config.watermark).toEqual({
					threshold: "60%",
					enabled: false,
					reserveTokens: 4096,
					models: {
						"provider/model": { threshold: 8192, reserveTokens: 1024 },
					},
				});
				expect(config.retain).toEqual({
					userTokens: 256,
					userTotalTokens: 512,
				});
				expect(config.compaction).toEqual({
					takeoverAuto: false,
					takeoverCompact: true,
				});
				expect(config.ui.notices).toBe(false);
			},
		);
	});

	it("rejects unknown keys and bad values with all fault paths", () => {
		withConfig(
			{
				watermark: {
					threshold: "0%",
					models: { "provider/model": { threshold: -1, extra: true } },
				},
				archive: { dir: "~someone/archive", retentionDays: -1 },
				retain: { userTokens: -1, userTotalTokens: 1.5 },
				compaction: { takeoverAuto: "yes" },
				extra: true,
			},
			(_dir, configPath) => {
				let message = "";
				try {
					loadConfig({ configPath });
				} catch (error) {
					message = String(error);
				}
				for (const path of [
					"extra",
					"watermark.threshold",
					"watermark.models.provider/model.threshold",
					"watermark.models.provider/model.extra",
					"archive.dir",
					"archive.retentionDays",
					"retain.userTokens",
					"retain.userTotalTokens",
					"compaction.takeoverAuto",
				])
					expect(message).toContain(path);
			},
		);
	});

	it("rejects invalid JSON", () => {
		withConfig("{", (_dir, configPath) => {
			expect(() => loadConfig({ configPath })).toThrow(/invalid JSON/);
		});
	});
});
