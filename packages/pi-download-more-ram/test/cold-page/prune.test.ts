import { existsSync } from "node:fs";
import {
	mkdir,
	mkdtemp,
	readdir,
	rm,
	utimes,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pruneColdPages } from "../../src/cold-page/index.ts";

const DAY_MS = 86_400_000;
/** spec 的默认值：30 天。 */
const RETENTION_MS = 2_592_000_000;
/** 时钟由调用方注入，测试不读 Date.now。 */
const NOW = 1_800_000_000_000;

const temps: string[] = [];

/** 每个用例一个真临时目录，跑完全部删掉：系统临时目录零残留。 */
async function temporaryAgentDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "pi-download-more-ram-prune-"));
	temps.push(dir);
	return dir;
}

afterEach(async () => {
	for (const dir of temps.splice(0))
		await rm(dir, { recursive: true, force: true });
});

/** 造一份 mtime 落在 NOW 之前 ageMs 的文件。 */
async function agedFile(
	path: string,
	ageMs: number,
	body: string,
): Promise<void> {
	await writeFile(path, body, "utf8");
	const at = new Date(NOW - ageMs);
	await utimes(path, at, at);
}

interface Fixture {
	agentDir: string;
	sessionDir: string;
	fresh: string;
	stalePage: string;
	staleCache: string;
}

/** 一份新原件、一份旧原件、一份旧的损坏缓存，都在同一个会话目录里。 */
async function fixture(): Promise<Fixture> {
	const agentDir = await temporaryAgentDir();
	const sessionDir = join(agentDir, "pi-download-more-ram", "pages", "sess");
	await mkdir(sessionDir, { recursive: true });
	const fresh = join(sessionDir, "fresh-0000000000000001.md");
	const stalePage = join(sessionDir, "stale-0000000000000002.md");
	const staleCache = join(sessionDir, "stale-0000000000000003.summary.json");
	await agedFile(fresh, DAY_MS, "# fresh\n");
	await agedFile(stalePage, 40 * DAY_MS, "# stale\n");
	await agedFile(staleCache, 40 * DAY_MS, '{ "topic": ');
	return { agentDir, sessionDir, fresh, stalePage, staleCache };
}

describe("pruneColdPages", () => {
	it("deletes only what is older than the retention window, corrupt cache included", async () => {
		const { agentDir, fresh, stalePage, staleCache } = await fixture();

		expect(
			await pruneColdPages({
				agentDir,
				now: NOW,
				pageRetentionMs: RETENTION_MS,
			}),
		).toBe(2);
		expect([existsSync(stalePage), existsSync(staleCache)]).toEqual([
			false,
			false,
		]);
		expect(existsSync(fresh)).toBe(true);
	});

	it("keeps the directories: the session dir and pages/ itself", async () => {
		const { agentDir, sessionDir } = await fixture();
		await pruneColdPages({
			agentDir,
			now: NOW,
			pageRetentionMs: RETENTION_MS,
		});

		expect(existsSync(sessionDir)).toBe(true);
		expect(existsSync(join(agentDir, "pi-download-more-ram", "pages"))).toBe(
			true,
		);
	});

	it("keeps a session dir it emptied", async () => {
		const agentDir = await temporaryAgentDir();
		const sessionDir = join(agentDir, "pi-download-more-ram", "pages", "sess");
		await mkdir(sessionDir, { recursive: true });
		await agedFile(
			join(sessionDir, "gone-0000000000000004.md"),
			40 * DAY_MS,
			"x",
		);

		expect(
			await pruneColdPages({
				agentDir,
				now: NOW,
				pageRetentionMs: RETENTION_MS,
			}),
		).toBe(1);
		expect(await readdir(sessionDir)).toEqual([]);
	});

	it("deletes nothing when pageRetentionMs is 0", async () => {
		const { agentDir, fresh, stalePage, staleCache } = await fixture();

		expect(
			await pruneColdPages({ agentDir, now: NOW, pageRetentionMs: 0 }),
		).toBe(0);
		expect([
			existsSync(stalePage),
			existsSync(staleCache),
			existsSync(fresh),
		]).toEqual([true, true, true]);
	});

	it("returns 0 for an agent dir that never held a page, and creates nothing", async () => {
		const agentDir = await temporaryAgentDir();

		expect(
			await pruneColdPages({
				agentDir,
				now: NOW,
				pageRetentionMs: RETENTION_MS,
			}),
		).toBe(0);
		expect(existsSync(join(agentDir, "pi-download-more-ram"))).toBe(false);
	});

	it("prunes expired chunk, reduce and tool .summary.json caches per pageRetentionMs", async () => {
		const agentDir = await temporaryAgentDir();
		const sessionDir = join(agentDir, "pi-download-more-ram", "pages", "sess");
		await mkdir(sessionDir, { recursive: true });
		const staleChunk = join(
			sessionDir,
			"chunk-e0-0000000000000001.summary.json",
		);
		const staleReduce = join(
			sessionDir,
			"reduce-r0-0000000000000002.summary.json",
		);
		const staleTool = join(sessionDir, "tool-e5-0000000000000003.summary.json");
		const freshChunk = join(
			sessionDir,
			"chunk-e9-0000000000000004.summary.json",
		);
		await agedFile(staleChunk, 40 * DAY_MS, "{}");
		await agedFile(staleReduce, 40 * DAY_MS, "{}");
		await agedFile(staleTool, 40 * DAY_MS, "{}");
		await agedFile(freshChunk, DAY_MS, "{}");

		expect(
			await pruneColdPages({
				agentDir,
				now: NOW,
				pageRetentionMs: RETENTION_MS,
			}),
		).toBe(3);
		expect([
			existsSync(staleChunk),
			existsSync(staleReduce),
			existsSync(staleTool),
			existsSync(freshChunk),
		]).toEqual([false, false, false, true]);
	});
});
