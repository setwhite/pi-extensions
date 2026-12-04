import { afterEach, describe, expect, it } from "vitest";
import type { CliError } from "../src/cli/errors.ts";
import { resolveTarget } from "../src/cli/resolve.ts";
import { cleanupCli, cliEnv } from "./support/cli-env.ts";
import { runKeyFor, type TestMetaInput, testMeta } from "./support/cli-meta.ts";

const CWD = "/work/repo";

afterEach(async () => {
	await cleanupCli();
});

type SeedInput = Omit<TestMetaInput, "runsDir">;

async function seed(...inputs: SeedInput[]): Promise<{ runsDir: string }> {
	const env = cliEnv({ cwd: CWD });
	for (const input of inputs) {
		await env.writeMeta(testMeta({ ...input, runsDir: env.runsDir }));
	}
	return { runsDir: env.runsDir };
}

describe("target resolution", () => {
	it("hits an exact runKey before anything else", async () => {
		const { runsDir } = await seed(
			{ id: "alpha", cwd: CWD, status: "done" },
			{ id: "alpha", cwd: CWD, status: "running", stamp: 2 },
		);

		const meta = await resolveTarget(runsDir, CWD, runKeyFor("alpha", 2));

		expect(meta.runKey).toBe(runKeyFor("alpha", 2));
		expect(meta.status).toBe("running");
	});

	it("hits a short id that is unique in the current cwd", async () => {
		const { runsDir } = await seed(
			{ id: "alpha", cwd: CWD, status: "done" },
			{ id: "beta", cwd: CWD, status: "running" },
		);

		await expect(resolveTarget(runsDir, CWD, "beta")).resolves.toMatchObject({
			id: "beta",
		});
	});

	it("picks the single active run among finished ones", async () => {
		const { runsDir } = await seed(
			{ id: "alpha", cwd: CWD, status: "done", stamp: 1 },
			{ id: "alpha", cwd: CWD, status: "running", stamp: 2 },
		);

		await expect(resolveTarget(runsDir, CWD, "alpha")).resolves.toMatchObject({
			runKey: runKeyFor("alpha", 2),
		});
	});

	it("counts needs_input as active when a done run shares the id", async () => {
		const { runsDir } = await seed(
			{ id: "alpha", cwd: CWD, status: "done", stamp: 1 },
			{ id: "alpha", cwd: CWD, status: "needs_input", stamp: 2 },
		);

		await expect(resolveTarget(runsDir, CWD, "alpha")).resolves.toMatchObject({
			runKey: runKeyFor("alpha", 2),
		});
	});

	it("reports ambiguous_id with every candidate when nothing narrows it", async () => {
		const { runsDir } = await seed(
			{ id: "alpha", cwd: CWD, status: "running", stamp: 1 },
			{ id: "alpha", cwd: CWD, status: "interrupting", stamp: 2 },
		);

		const error = await resolveTarget(runsDir, CWD, "alpha").catch(
			(caught: unknown) => caught,
		);

		expect((error as CliError).code).toBe("ambiguous_id");
		expect((error as Error).message).toContain(runKeyFor("alpha", 1));
		expect((error as Error).message).toContain(runKeyFor("alpha", 2));
	});

	it("falls back to a cancelled run so stop stays idempotent", async () => {
		const { runsDir } = await seed({
			id: "alpha",
			cwd: CWD,
			status: "cancelled",
		});

		await expect(resolveTarget(runsDir, CWD, "alpha")).resolves.toMatchObject({
			status: "cancelled",
		});
	});

	it("reports unknown_id when no run matches", async () => {
		const { runsDir } = await seed({ id: "alpha", cwd: CWD });

		await expect(resolveTarget(runsDir, CWD, "beta")).rejects.toMatchObject({
			code: "unknown_id",
		});
	});
});
