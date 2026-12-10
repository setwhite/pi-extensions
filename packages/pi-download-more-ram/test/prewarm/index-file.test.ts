import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import type {
	DirectoryGroup,
	PageListEntry,
	PageRef,
} from "../../src/directory/index.ts";
import type { PagePlan, PageWriteTarget } from "../../src/pages/index.ts";
import {
	commitPrewarm,
	type PreparedCompaction,
	PrewarmController,
	type PrewarmJob,
	type PrewarmStream,
} from "../../src/prewarm/index.ts";

const USAGE = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const temps: string[] = [];

afterEach(async () => {
	for (const directory of temps.splice(0)) {
		await rm(directory, { recursive: true, force: true });
	}
});

async function temporaryDir(): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "pi-download-ram-index-"));
	temps.push(directory);
	return directory;
}

function budget(tokens: number): Config {
	const config = structuredClone(DEFAULTS);
	config.index.budgetTokens = tokens;
	config.log.level = "silent";
	return config;
}

function stream(): PrewarmStream {
	return (() => ({
		result: async () => ({
			role: "assistant",
			content: [
				{ type: "text", text: "p001-001 实现落地\n> 页文件怎么写 -> p001" },
			],
			api: "anthropic-messages",
			provider: "fake",
			model: "model",
			usage: USAGE,
			stopReason: "stop",
			timestamp: 1,
		}),
	})) as unknown as PrewarmStream;
}

function group(topic: string): DirectoryGroup {
	return {
		from: 1,
		to: 1,
		topic,
		pointers: [{ when: topic, path: "/pages/p001.md" }],
	};
}

function jobOf(
	directory: string,
	previous: PrewarmJob["previous"],
): PrewarmJob {
	const target: PageWriteTarget = {
		dir: join(directory, "pages"),
		sessionId: "session0001",
		branchLeafId: "leaf0001",
	};
	const entry: PageListEntry = {
		number: 1,
		from: 1,
		to: 2,
		task: "实现落地",
		anchors: ["开始写代码"],
		tools: ["bash"],
	};
	const plan: PagePlan = {
		number: 1,
		from: 1,
		to: 2,
		task: "实现落地",
		turns: [
			{
				entries: [
					{ index: 1, role: "user", content: "开始写代码" },
					{ index: 2, role: "bash", content: "ok" },
				],
			},
		],
		tokens: 1,
		bytes: 1,
	};
	const page: PageRef = {
		number: 1,
		from: 1,
		to: 2,
		task: "实现落地",
		path: join(target.dir, "p001-t1-2-abcd1234.md"),
		anchors: ["开始写代码"],
		tools: ["bash"],
	};
	return {
		key: "leaf0001",
		messages: [{ role: "user", content: "主会话", timestamp: 1 }],
		model: { id: "model" } as PrewarmJob["model"],
		sessionId: target.sessionId,
		pageRefs: [page],
		pageList: [entry],
		pages: [{ page: plan, target, entry }],
		previous,
		target,
		config: budget(25),
	};
}

async function run(job: PrewarmJob): Promise<PreparedCompaction> {
	const controller = new PrewarmController({ stream: stream() });
	controller.start(job);
	const waited = await controller.wait(job.key, 500, undefined);
	if (waited.kind !== "ready") throw new Error("prewarm failed");
	await commitPrewarm(waited.artifact, job.config);
	return waited.artifact;
}

describe("index files", () => {
	it("moves the oldest groups into index-001.md without dropping lines", async () => {
		const directory = await temporaryDir();
		const previous = {
			summary:
				"## Pages\n- 旧一\n  When checking 旧一, read `/pages/p001.md`\n- 旧二\n  When checking 旧二, read `/pages/p001.md`",
			ours: true,
			groups: [group("旧一"), group("旧二")],
		};
		const artifact = await run(jobOf(directory, previous));

		expect(artifact.indexRef).toContain("index-001.md");
		expect(artifact.summary).toContain("- 更早的历史：");
		expect(artifact.summary).toContain("index-001.md");
		const index = await readFile(artifact.indexRef ?? "", "utf8");
		expect(index).toContain("- 旧一");
		expect(index).toContain("- 旧二");
		expect(index).toContain("- 实现落地");
		expect(artifact.detailsGroups).toEqual([]);
	});

	it("carries index-001.md forward into index-002.md", async () => {
		const directory = await temporaryDir();
		const first = await run(jobOf(directory, { ours: false, groups: [] }));
		const second = await run(
			jobOf(directory, {
				summary: first.summary,
				ours: true,
				groups: first.detailsGroups ?? [],
				...(first.indexRef === undefined ? {} : { indexRef: first.indexRef }),
			}),
		);

		expect(second.indexRef).toContain("index-002.md");
		expect(second.summary).toContain("index-002.md");
		const before = await readFile(first.indexRef ?? "", "utf8");
		const after = await readFile(second.indexRef ?? "", "utf8");
		expect(after.startsWith(before.trimEnd())).toBe(true);
	});

	it("keeps counting when the leaf already holds a four-digit index file", async () => {
		const directory = await temporaryDir();
		const leaf = join(directory, "pages", "session0", "leaf0001");
		await mkdir(leaf, { recursive: true });
		const planted = "## Pages\n- 更早的历史：旧 …";
		const previousIndex = join(leaf, "index-1000.md");
		await writeFile(previousIndex, planted, "utf8");

		const artifact = await run(
			jobOf(directory, {
				summary: "## Pages\n- 旧\n  When checking 旧, read `/pages/p001.md`",
				ours: true,
				groups: [group("旧"), group("旧二")],
				indexRef: previousIndex,
			}),
		);

		expect(artifact.indexRef).toBe(join(leaf, "index-1001.md"));
		const after = await readFile(artifact.indexRef ?? "", "utf8");
		expect(after.startsWith(planted.trimEnd())).toBe(true);
	});

	it("does not start a move when the previous index file is missing", async () => {
		const directory = await temporaryDir();
		const artifact = await run(
			jobOf(directory, {
				summary:
					"## Pages\n- 更早的历史：旧 …\n  When checking 早期 1 组（p001-p001）, read `/missing/index-001.md`",
				ours: true,
				groups: [group("旧")],
				indexRef: join(directory, "missing", "index-001.md"),
			}),
		);

		expect(artifact.indexRef).toContain("missing");
		expect(artifact.indexRef).toContain("index-001.md");
		expect(artifact.summary).toContain("旧");
		expect(
			existsSync(
				join(directory, "pages", "session0", "leaf0001", "index-001.md"),
			),
		).toBe(false);
	});
});
