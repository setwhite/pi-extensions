import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import type { DirectoryGroup } from "../../src/directory/index.ts";
import {
	indexLinks,
	indexPathFor,
	type PagePlan,
	type PageWriteTarget,
} from "../../src/pages/index.ts";
import {
	commitPrewarm,
	type DirectorySnapshot,
	type PrewarmCommit,
	PrewarmController,
	type PrewarmJob,
	type PrewarmStream,
} from "../../src/prewarm/index.ts";
import { temporaryDir } from "../temporary-dir.ts";

const USAGE = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function budget(tokens: number): Config {
	const config = structuredClone(DEFAULTS);
	config.index.budgetTokens = tokens;
	config.log.level = "silent";
	return config;
}

function stream(job?: PrewarmJob): PrewarmStream {
	const text = job
		? job.pages
				.map(
					({ entry }) => `p${String(entry.number).padStart(3, "0")} 实现落地`,
				)
				.join("\n")
		: "p001 实现落地";
	return (() => ({
		result: async () => ({
			role: "assistant",
			content: [{ type: "text", text: `${text}\n## Working state\n实现落地` }],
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
	previous: Omit<PrewarmJob["previous"], "pages">,
	number = 1,
): PrewarmJob {
	const target: PageWriteTarget = {
		dir: join(directory, "pages"),
		sessionId: "session0001",
		branchLeafId: "leaf0001",
	};
	const plan: PagePlan = {
		number,
		from: 1,
		to: 2,
		task: "实现落地",
		turns: [
			{
				entries: [
					{ index: 1, role: "user", content: "实现落地" },
					{ index: 2, role: "bash", content: "ok" },
				],
			},
		],
		tokens: 1,
		bytes: 1,
	};
	const entry = {
		number,
		from: 1,
		to: 2,
		task: "实现落地",
		path: join(
			target.dir,
			`p${String(number).padStart(3, "0")}-t1-2-abcd1234.md`,
		),
		anchors: ["实现落地"],
		tools: ["bash"],
	};
	return {
		key: "leaf0001",
		cycle: "session0001:root:",
		cutIndex: 2,
		messages: [{ role: "user", content: "主会话", timestamp: 1 }],
		model: { id: "model" } as PrewarmJob["model"],
		sessionId: target.sessionId,
		pages: [{ page: plan, target, entry }],
		previous: { ...previous, pages: [] },
		target,
		// 用最小预算触发索引搬运，不依赖系统临时目录的路径长度。
		config: budget(1),
	};
}

async function prepare(job: PrewarmJob) {
	const controller = new PrewarmController({
		stream: stream(job),
	});
	const result = await controller.start(job);
	if (result.kind !== "ready")
		throw new Error(
			result.kind === "failed" ? result.message : "prewarm aborted",
		);
	return result.artifact;
}

async function run(job: PrewarmJob): Promise<DirectorySnapshot> {
	const artifact = await prepare(job);
	await commitPrewarm(artifact.commit);
	return artifact.directory;
}

describe("index files", () => {
	it("writes no page when the commit signal is already aborted", async () => {
		const directory = await temporaryDir();
		const artifact = await prepare(
			jobOf(directory, { ours: false, summary: "", groups: [] }),
		);

		await expect(
			commitPrewarm(artifact.commit, AbortSignal.abort()),
		).rejects.toThrow(/abort/i);
		expect(existsSync(join(directory, "pages"))).toBe(false);
	});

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
		expect(index).toContain("p001-t1-2-abcd1234.md` 实现落地");
		expect(artifact.groups).toEqual([]);
	});

	it("carries index-001.md forward into index-002.md", async () => {
		const directory = await temporaryDir();
		const first = await run(
			jobOf(directory, { ours: false, summary: "", groups: [] }),
		);
		const second = await run(jobOf(directory, { ...first, ours: true }));

		expect(second.indexRef).toContain("index-002.md");
		expect(second.summary).toContain("index-002.md");
		expect(second.summary).toContain("- 更早的历史：实现落地，");
		const before = await readFile(first.indexRef ?? "", "utf8");
		const after = await readFile(second.indexRef ?? "", "utf8");
		expect(after.startsWith(before.trimEnd())).toBe(true);
	});

	it("writes an inherited pending index at its planned path", async () => {
		const directory = await temporaryDir();
		// 第一轮在 leaf0000 选定搬运行，第二轮的分支已走到 leaf0001。
		const planned: PageWriteTarget = {
			dir: join(directory, "pages"),
			sessionId: "session0001",
			branchLeafId: "leaf0000",
		};
		const content = "- 旧一\n  When checking 旧一, read `/pages/p001.md`";
		const pending: PrewarmCommit = {
			pages: [],
			target: planned,
			indexes: [{ target: planned, number: 1, content }],
		};
		const job = jobOf(directory, {
			summary: "## Pages\n- 旧一",
			ours: true,
			groups: [group("旧一")],
			indexRef: indexPathFor(planned, 1),
			pending,
		});
		// 预算留足：本轮不搬运，只用轮次一选定的搬运行。
		const artifact = await prepare({
			...job,
			config: budget(8_192),
			target: { ...job.target, branchLeafId: "leaf0001" },
		});

		expect(artifact.directory.indexRef).toBe(indexPathFor(planned, 1));
		expect(artifact.commit.indexes).toEqual(pending.indexes);
		await commitPrewarm(artifact.commit);

		expect(await readFile(indexPathFor(planned, 1), "utf8")).toBe(
			`${content}\n`,
		);
		expect(existsSync(indexPathFor(artifact.commit.target, 1))).toBe(false);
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

	it("seals a 49 KiB legacy index in place and routes to both segments", async () => {
		const directory = await temporaryDir();
		const leaf = join(directory, "pages", "session0", "leaf0001");
		await mkdir(leaf, { recursive: true });
		const legacyRef = join(leaf, "index-001.md");
		const planted = [1, 2, 3]
			.map(
				(n) =>
					`- 旧${n}\n  When checking ${"旧".repeat(5500)}, read \`/legacy/p00${n}-t1-2-abcd1234.md\``,
			)
			.join("\n");
		expect(Buffer.byteLength(planted)).toBeGreaterThan(48 * 1024);
		expect(Buffer.byteLength(planted)).toBeLessThan(50 * 1024);
		await writeFile(legacyRef, planted);
		const artifact = await run(
			jobOf(
				directory,
				{
					summary: "## Pages\n- 更早的历史",
					ours: true,
					groups: [],
					indexRef: legacyRef,
				},
				4,
			),
		);

		const root = await readFile(artifact.indexRef ?? "", "utf8");
		expect(root).toContain("p001-p003");
		expect(root).toContain("p004-p004");
		expect(root).not.toContain("/legacy/");
		const paths = [...root.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
		expect(paths).toHaveLength(2);
		expect(paths[0]).toBe(legacyRef.replaceAll("\\", "/"));
		expect(await readFile(paths[0] ?? "", "utf8")).toBe(planted);
		expect(await readFile(paths[1] ?? "", "utf8")).toContain(
			"p004-t1-2-abcd1234.md` 实现落地",
		);
		expect(artifact.summary).toContain("早期 4 组");
		expect(artifact.summary).not.toContain("旧3");
	});

	it("rejects an indivisible oversized group before writing anything", async () => {
		const directory = await temporaryDir();
		const job = jobOf(directory, {
			ours: true,
			summary: "## Pages",
			groups: [group("字".repeat(9000))],
		});
		await expect(prepare(job)).rejects.toThrow(
			"archive index exceeds read limit",
		);
		expect(existsSync(job.target.dir)).toBe(false);
	});

	it("splits UTF-8 groups by bytes without truncating their pointers", async () => {
		const directory = await temporaryDir();
		const pointer = "字".repeat(8400);
		const groups = [1, 2].map((n) => ({
			from: n,
			to: n,
			topic: `group ${n}`,
			pointers: [{ when: pointer, path: `/p00${n}-t1-2-abcd1234.md` }],
		}));
		const artifact = await run(
			jobOf(directory, { ours: true, summary: "## Pages", groups }, 3),
		);
		const root = await readFile(artifact.indexRef ?? "", "utf8");
		const links = indexLinks(root) ?? [];
		expect(links).toHaveLength(2);
		for (const [i, link] of links.entries()) {
			const text = await readFile(link.path, "utf8");
			expect(Buffer.byteLength(text)).toBeLessThanOrEqual(48 * 1024);
			expect(text).toContain(`  \`/p00${i + 1}-t1-2-abcd1234.md\` ${pointer}`);
		}
	});

	it("seals a pending flat index on overflow and reaches both batches from the new root", async () => {
		const directory = await temporaryDir();
		const job = jobOf(directory, { ours: false, summary: "", groups: [] });
		// 每批能独立放进平铺索引，合并才会触发分段。
		job.config.prompt.pointer = `${"字".repeat(8400)} {topic} \`{path}\``;
		const first = await prepare(job);
		const next = jobOf(
			directory,
			{ ...first.directory, ours: true, pending: first.commit },
			2,
		);
		const second = await prepare({
			...next,
			config: job.config,
			target: { ...next.target, branchLeafId: "leaf0002" },
		});
		expect(existsSync(job.target.dir)).toBe(false);
		await commitPrewarm(second.commit);

		const root = await readFile(second.directory.indexRef ?? "", "utf8");
		const links = indexLinks(root) ?? [];
		expect(links).toMatchObject([
			{ from: 1, to: 1, path: first.directory.indexRef?.replaceAll("\\", "/") },
			{ from: 2, to: 2 },
		]);
		for (const [i, link] of links.entries()) {
			const body = await readFile(link.path, "utf8");
			expect(indexLinks(body)).toBeUndefined();
			expect(body).toContain(`p00${i + 1}-t1-2-abcd1234.md`);
		}
	});

	it("retains pending children but not the superseded root across a navigation split", async () => {
		const directory = await temporaryDir();
		// 只触发行数上限。每组跨越半个文件，不能从组中间切开。
		const groups = Array.from({ length: 8 }, (_, i) => ({
			...group(`old-${i}`),
			from: i + 1,
			to: i + 1,
			pointers: [
				{
					when: "x\n".repeat(950),
					path: `/history/p00${i + 1}-t1-2-abcd1234.md`,
				},
			],
		}));
		const first = await prepare(
			jobOf(directory, { ours: true, summary: "## Pages", groups }, 9),
		);
		const next = jobOf(
			directory,
			{
				...first.directory,
				ours: true,
				pending: first.commit,
			},
			10,
		);
		const second = await prepare({
			...next,
			target: { ...next.target, branchLeafId: "leaf0002" },
		});
		expect(existsSync(next.target.dir)).toBe(false);
		await commitPrewarm(second.commit);
		expect(existsSync(first.directory.indexRef ?? "")).toBe(false);

		const root = await readFile(second.directory.indexRef ?? "", "utf8");
		const links = indexLinks(root);
		expect(links).toMatchObject([
			{ depth: 1, from: 1, to: 9 },
			{ depth: 0, from: 10, to: 10 },
		]);
		const branch = await readFile(links?.[0]?.path ?? "", "utf8");
		const children = indexLinks(branch) ?? [];
		expect(children).toHaveLength(8);
		for (const [i, child] of children.entries()) {
			const text = await readFile(child.path, "utf8");
			expect(text).toContain(`- old-${i}\n`);
			expect(text).toContain(`/history/p00${i + 1}-t1-2-abcd1234.md`);
			expect(text.split("\n").length).toBeLessThanOrEqual(2000);
		}
		expect(await readFile(links?.[1]?.path ?? "", "utf8")).toContain(
			"p010-t1-2-abcd1234.md` 实现落地",
		);
	}, 15_000);

	it.each(["missing", "empty"])(
		"does not start a move when the previous index file is %s",
		async (state) => {
			const directory = await temporaryDir();
			const indexRef = join(directory, "index-001.md");
			if (state === "empty") await writeFile(indexRef, "");
			const artifact = await run(
				jobOf(directory, {
					summary: `## Pages\n- 更早的历史：旧 …\n  When checking 早期 1 组（p001-p001）, read \`${indexRef}\``,
					ours: true,
					groups: [group("旧")],
					indexRef,
				}),
			);

			expect(artifact.indexRef).toBe(indexRef);
			expect(artifact.summary).toContain("旧");
			expect(
				existsSync(
					join(directory, "pages", "session0", "leaf0001", "index-002.md"),
				),
			).toBe(false);
		},
	);
});
