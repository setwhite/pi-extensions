import { readRunMeta, writeRunMeta } from "pi-herdr-subagents-lite/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { takeOver } from "../src/cli/meta-record.ts";
import { cleanupCli, cliEnv } from "./support/cli-env.ts";
import { testMeta } from "./support/cli-meta.ts";

afterEach(async () => {
	await cleanupCli();
});

describe("meta takeOver", () => {
	it("keeps a stale done snapshot instead of overwriting it", async () => {
		const env = cliEnv({ cwd: "/work/repo" });
		const stale = testMeta({
			runsDir: env.runsDir,
			id: "alpha",
			cwd: env.cwd,
			status: "running",
			generation: 0,
			updatedAt: 1,
		});
		await env.writeMeta(stale);
		const done = {
			...stale,
			status: "done" as const,
			seq: 1,
			generation: 1,
			updatedAt: 2,
		};
		await writeRunMeta(stale.runDir, done);

		await expect(
			takeOver(stale, { status: "failed", updatedAt: 3 }),
		).resolves.toBeUndefined();
		await expect(readRunMeta(stale.runDir)).resolves.toEqual(done);
	});

	it("lets only one same-generation takeover win", async () => {
		const env = cliEnv({ cwd: "/work/repo" });
		const stale = testMeta({
			runsDir: env.runsDir,
			id: "alpha",
			cwd: env.cwd,
			status: "running",
			generation: 0,
			updatedAt: 1,
		});
		await env.writeMeta(stale);

		const results = await Promise.all([
			takeOver(stale, { status: "cancelled", updatedAt: 2 }),
			takeOver(stale, { status: "interrupting", updatedAt: 3 }),
		]);
		expect(results.filter((meta) => meta !== undefined)).toHaveLength(1);
		const current = await readRunMeta(stale.runDir);
		expect(current?.generation).toBe(1);
		expect(["cancelled", "interrupting"]).toContain(current?.status);
	});
});
