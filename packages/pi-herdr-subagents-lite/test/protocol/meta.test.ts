import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	listRunMetas,
	type RunMeta,
	readRunMeta,
	writeRunMeta,
} from "../../src/protocol/index.ts";

const dirs: string[] = [];

async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "pi-herdr-meta-"));
	dirs.push(dir);
	return dir;
}

afterEach(async () => {
	await Promise.all(
		dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
	);
});

function fullMeta(runDir: string, overrides: Partial<RunMeta> = {}): RunMeta {
	return {
		version: 1,
		id: "alpha",
		runKey: "1700000000000-00000000-alpha",
		status: "running",
		paneId: "w1:p1",
		sessionFile: join(runDir, "session.jsonl"),
		runDir,
		cwd: "/work/repo",
		args: ["--session", "s.jsonl", "--exclude-tools", "ask"],
		env: { PI_SUBAGENT_DEPTH: "1", PI_SUBAGENT_ID: "alpha" },
		kind: "pi",
		worktree: { workspaceId: "w9", path: "/work/wt" },
		worktreeCleanup: "kept",
		seq: 3,
		generation: 2,
		updatedAt: 1_700_000_000_123,
		...overrides,
	};
}

describe("run meta", () => {
	it("round-trips every field through run.json", async () => {
		const runDir = await tempDir();
		const meta = fullMeta(runDir);

		await writeRunMeta(runDir, meta);

		await expect(readRunMeta(runDir)).resolves.toEqual(meta);
	});

	it("treats a missing or broken run.json as no record", async () => {
		const empty = await tempDir();
		const broken = await tempDir();
		await writeFile(join(broken, "run.json"), "{not json");

		await expect(readRunMeta(empty)).resolves.toBeUndefined();
		await expect(readRunMeta(broken)).resolves.toBeUndefined();
	});

	it("lists only real run directories, newest first", async () => {
		const runsDir = await tempDir();
		const oldest = join(runsDir, "run-oldest");
		const newest = join(runsDir, "run-newest");
		const broken = join(runsDir, "run-broken");
		await mkdir(oldest, { recursive: true });
		await mkdir(newest, { recursive: true });
		await mkdir(broken, { recursive: true });
		await writeFile(join(runsDir, "stray.txt"), "not a directory");
		await writeFile(join(broken, "run.json"), "{not json");
		await writeRunMeta(
			oldest,
			fullMeta(oldest, { id: "oldest", updatedAt: 1_000 }),
		);
		await writeRunMeta(
			newest,
			fullMeta(newest, { id: "newest", updatedAt: 2_000 }),
		);

		const metas = await listRunMetas(runsDir);

		expect(metas.map((meta) => meta.id)).toEqual(["newest", "oldest"]);
		expect(metas[0]?.updatedAt).toBe(2_000);
	});

	it("returns an empty list for a runs directory that does not exist", async () => {
		const runsDir = join(await tempDir(), "missing");

		await expect(listRunMetas(runsDir)).resolves.toEqual([]);
	});
});
