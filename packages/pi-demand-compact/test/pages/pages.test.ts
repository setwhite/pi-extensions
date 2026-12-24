import {
	mkdir,
	readdir,
	readFile,
	rm,
	stat,
	utimes,
	writeFile,
} from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { DEFAULTS } from "../../src/config/index.ts";
import {
	cleanExpiredPages,
	indexNumberOf,
	nextIndexNumber,
	nextPageNumber,
	type PageEntry,
	type PagePlan,
	type PageTurn,
	pageNumbersIn,
	planPages,
	preparePageFile,
	prepareToolFile,
	readPageListEntry,
	renderNavigation,
	toolRelPathsIn,
	writePage,
	writePreparedPage,
	writePreparedToolFile,
} from "../../src/pages/index.ts";
import { temporaryDir } from "../temporary-dir.ts";

vi.mock(import("node:fs/promises"), { spy: true });

function entry(
	index: number,
	role: string,
	content: string,
	extra: Partial<PageEntry> = {},
): PageEntry {
	return { index, role, content, ...extra };
}

function turn(...entries: PageEntry[]): PageTurn {
	return { entries };
}

function onePage(...turns: PageTurn[]): PagePlan {
	const [page] = planPages(turns, {
		minTokens: 1_000_000,
		maxBytes: 1_000_000,
	});
	if (page === undefined) throw new Error("expected one page");
	return page;
}

describe("planPages", () => {
	it("counts headings and separators before adding a complete turn", async () => {
		const turns = [
			turn(entry(1, "user", "start")),
			turn(entry(2, "assistant", "a".repeat(85))),
		];
		const full = await preparePageFile(onePage(...turns), {
			dir: "/cold",
			sessionId: "s",
			branchLeafId: "a",
		});
		const pages = planPages(
			turns,
			{ minTokens: 16_384, maxBytes: Buffer.byteLength(full.content) - 1 },
			DEFAULTS.prompt,
		);
		expect(pages.map((page) => page.from)).toEqual([1, 2]);
		expect(pages[1]?.task).toBe("start");
	});

	it.each(["文😀".repeat(18_000), "out\n".repeat(5_000)])(
		"keeps every code point within Pi byte and line limits",
		async (text) => {
			const target = { dir: "/cold", sessionId: "s", branchLeafId: "a" };
			const pages = planPages(
				[
					turn(
						entry(1, "assistant", "tool call"),
						entry(2, "bash", text, { tool: "pnpm test" }),
					),
				],
				{ minTokens: 16_384, maxBytes: 100_000 },
				DEFAULTS.prompt,
			);
			expect(pages.length).toBeGreaterThan(2);
			const parts = pages.flatMap((p) =>
				p.turns.flatMap((t) => t.entries.filter((e) => e.index === 2)),
			);
			expect(parts.map((p) => p.part)).toEqual(parts.map((_, i) => i + 1));
			expect(parts.map((p) => p.content).join("")).toBe(text);
			for (const page of pages) {
				const { content } = await preparePageFile(page, target);
				expect(Buffer.byteLength(content)).toBeLessThanOrEqual(49_152);
				expect(content.split("\n").length).toBeLessThanOrEqual(1900);
				expect(content).not.toContain("�");
			}
		},
	);

	it("rejects a cold page when even its header cannot fit", () => {
		expect(() =>
			planPages(
				[turn(entry(1, "user", "hello"))],
				{ minTokens: 1, maxBytes: 1 },
				DEFAULTS.prompt,
			),
		).toThrow("too small");
	});

	it("seals a page after the turn that reaches minTokens", () => {
		const turns = [
			turn(entry(1, "user", "x".repeat(400))),
			turn(entry(2, "user", "x".repeat(400))),
			turn(entry(3, "user", "x".repeat(400))),
		];

		const pages = planPages(turns, {
			minTokens: 150,
			maxBytes: 1_000_000,
		});

		expect(pages.map((page) => [page.number, page.from, page.to])).toEqual([
			[1, 1, 2],
			[2, 3, 3],
		]);
	});

	it("uses the byte limit when it comes first", () => {
		const turns = [
			turn(entry(1, "user", "x".repeat(400))),
			turn(entry(2, "user", "x".repeat(400))),
			turn(entry(3, "user", "x".repeat(400))),
		];

		const pages = planPages(turns, {
			minTokens: 1_000_000,
			maxBytes: 500,
		});

		expect(pages.map((page) => [page.from, page.to])).toEqual([
			[1, 2],
			[3, 3],
		]);
	});

	it("isolates a single turn that is already over the limit", () => {
		const turns = [
			turn(entry(1, "bash", "x".repeat(1_000))),
			turn(entry(2, "user", "ok")),
		];

		const pages = planPages(turns, {
			minTokens: 1_000_000,
			maxBytes: 100,
		});

		expect(pages.map((page) => [page.from, page.to])).toEqual([
			[1, 1],
			[2, 2],
		]);
	});

	it("seals the pending prefix before an over-limit byte turn", () => {
		const turns = [
			turn(entry(1, "user", "ok")),
			turn(entry(2, "bash", "x".repeat(1_000))),
		];

		const pages = planPages(turns, {
			minTokens: 1_000_000,
			maxBytes: 100,
		});

		expect(pages.map((page) => [page.from, page.to])).toEqual([
			[1, 1],
			[2, 2],
		]);
	});

	it("seals the pending prefix before an over-limit token turn", () => {
		const turns = [
			turn(entry(1, "user", "a")),
			turn(entry(2, "user", "x".repeat(4_000))),
		];

		const pages = planPages(turns, {
			minTokens: 100,
			maxBytes: 1_000_000,
		});

		expect(pages.map((page) => [page.from, page.to])).toEqual([
			[1, 1],
			[2, 2],
		]);
	});

	it("skips empty turns without losing the entry range", () => {
		const pages = planPages(
			[
				turn(),
				turn(entry(1, "user", "a"), entry(2, "assistant", "b")),
				turn(entry(3, "assistant", "c")),
			],
			{ minTokens: 1_000_000, maxBytes: 1_000_000 },
		);

		expect(pages).toHaveLength(1);
		expect(pages[0]).toMatchObject({ from: 1, to: 3 });
		expect(pages[0]?.turns).toHaveLength(2);
	});

	it("numbers pages from firstPage", () => {
		const turns = [
			turn(entry(1, "user", "x".repeat(400))),
			turn(entry(2, "user", "x".repeat(400))),
			turn(entry(3, "user", "x".repeat(400))),
		];

		const pages = planPages(turns, {
			minTokens: 150,
			maxBytes: 1_000_000,
			firstPage: 7,
		});

		expect(pages.map((page) => page.number)).toEqual([7, 8]);
	});

	it("uses the latest user request as the page task", () => {
		const page = onePage(
			turn(entry(1, "user", "first\nbody")),
			turn(
				entry(2, "assistant", "reply"),
				entry(3, "user", "second\r\n\n  question"),
			),
		);

		expect(page.task).toBe("second question");
	});

	it("recognizes a user turn behind metadata without splitting a tool exchange", () => {
		const pages = planPages(
			[
				turn(
					entry(71, "user", "预热"),
					entry(72, "assistant", "交付".repeat(50)),
				),
				turn(entry(73, "other", "状态"), entry(74, "user", "水位线")),
				turn(entry(75, "assistant", "call"), entry(76, "bash", "ok")),
			],
			{ minTokens: 80, maxBytes: 49_152, splitByUserTurn: true },
		);
		expect(pages.map(({ from, to, task }) => [from, to, task])).toEqual([
			[71, 72, "预热"],
			[73, 76, "水位线"],
		]);
	});

	it("truncates the task to 60 characters", () => {
		const page = onePage(turn(entry(1, "user", "任".repeat(70))));

		expect(page.task).toBe("任".repeat(60));
		expect(Array.from(page.task)).toHaveLength(60);
	});

	it("carries the task into pages that have no user entry", () => {
		const pages = planPages(
			[turn(entry(1, "user", "plan")), turn(entry(2, "assistant", "reply"))],
			{ minTokens: 1, maxBytes: 1_000_000 },
		);

		expect(pages.map((page) => page.task)).toEqual(["plan", "plan"]);
	});
});

describe("writePage", () => {
	it("writes the two-line header and one heading per entry", async () => {
		const directory = await temporaryDir();
		const page = onePage(
			turn(
				entry(140, "user", "开始写代码"),
				entry(142, "bash", "boom", {
					tool: "pnpm test",
					exitCode: 1,
				}),
			),
		);

		const path = await writePage(page, {
			dir: directory,
			sessionId: "session-12345678",
			branchLeafId: "leaf-abcdef12",
		});

		expect(await readFile(path, "utf8")).toBe(
			"# p001\ntask: 开始写代码\n\n## t140  user\n开始写代码\n\n## t142  bash  pnpm test  exit=1\nboom\n",
		);
		const parts = relative(directory, path).split(sep);
		expect(parts).toHaveLength(3);
		expect(parts[0]).toBe("session-");
		expect(parts[1]).toBe("leaf-abc");
		expect(parts[2]).toMatch(/^p001-t140-142-[0-9a-f]{8}\.md$/);
	});

	it("commits the exact preview without writing or reserving a number early", async () => {
		const dir = await temporaryDir();
		const target = { dir, sessionId: "session", branchLeafId: "leaf" };
		const plan = onePage(turn(entry(1, "user", "预热快照")));
		const file = await preparePageFile(plan, target);

		expect(await readdir(dir)).toEqual([]);
		expect(await writePreparedPage(file)).toBe(file.path);
		expect(await readFile(file.path, "utf8")).toBe(file.content);
		expect(await nextPageNumber(target, [])).toBe(2);
		expect(await writePage(plan, target)).toBe(file.path);
	});

	it("skips the second write and keeps the mtime", async () => {
		const directory = await temporaryDir();
		const target = {
			dir: directory,
			sessionId: "s",
			branchLeafId: "b",
		};
		const page = onePage(turn(entry(1, "user", "hello")));
		const first = await writePage(page, target);
		const before = await stat(first);
		await delay(20);
		const second = await writePage(page, target);
		const after = await stat(second);

		expect(second).toBe(first);
		expect(after.mtimeMs).toBe(before.mtimeMs);
		expect(await readdir(join(directory, "s", "b"))).toEqual([basename(first)]);
	});

	it("rejects a conflicting page instead of silently accepting the old contents", async () => {
		const dir = await temporaryDir();
		const target = { dir, sessionId: "s", branchLeafId: "b" };
		const plan = onePage(turn(entry(1, "user", "expected")));
		const path = await writePage(plan, target);
		await writeFile(path, "different");

		await expect(writePage(plan, target)).rejects.toThrow();
		expect(await readFile(path, "utf8")).toBe("different");
	});

	it("honors custom page templates", async () => {
		const directory = await temporaryDir();
		const page = onePage(turn(entry(1, "user", "hello")));
		const path = await writePage(page, {
			dir: directory,
			sessionId: "s",
			branchLeafId: "b",
			prompt: { pageHeading: "Page {id}", taskLine: "Task: {task}" },
		});

		expect(await readFile(path, "utf8")).toContain(
			"Page p001\nTask: hello\n\n## t1  user\nhello\n",
		);
		expect(await readPageListEntry(path, "Task: {task}")).toMatchObject({
			number: 1,
			from: 1,
			to: 1,
			task: "hello",
		});
		expect(await readPageListEntry(path)).toBeUndefined();
	});

	it("keeps hostile ids inside the pages directory", async () => {
		const directory = await temporaryDir();
		const page = onePage(turn(entry(1, "user", "hello")));
		const path = await writePage(page, {
			dir: directory,
			sessionId: "../../escape",
			branchLeafId: "..\\..\\x",
		});

		expect(path.startsWith(`${directory}${sep}`)).toBe(true);
		expect(relative(directory, path).split(sep)).not.toContain("..");
	});
});

describe("nextPageNumber", () => {
	it("continues after the largest page across leaf directories", async () => {
		const directory = await temporaryDir();
		const first = onePage(turn(entry(1, "user", "one")));
		const second = onePage(turn(entry(2, "user", "two")));
		await writePage(first, {
			dir: directory,
			sessionId: "s",
			branchLeafId: "b1",
		});
		await writePage(
			{ ...second, number: 2 },
			{
				dir: directory,
				sessionId: "s",
				branchLeafId: "b2",
			},
		);

		expect(await nextPageNumber({ dir: directory, sessionId: "s" })).toBe(3);
	});

	it("counts pages from the artifact as used", async () => {
		const directory = await temporaryDir();

		expect(
			await nextPageNumber({ dir: directory, sessionId: "s" }, [4, 9]),
		).toBe(10);
	});

	it("keeps counting after the leaf directories are removed", async () => {
		const directory = await temporaryDir();
		const page = onePage(turn(entry(7, "user", "seven")));
		await writePage(
			{ ...page, number: 7 },
			{ dir: directory, sessionId: "s", branchLeafId: "b" },
		);
		await rm(join(directory, "s", "b"), { recursive: true, force: true });

		expect(await nextPageNumber({ dir: directory, sessionId: "s" })).toBe(8);
	});

	it("falls back to scanning when the counter cannot be read", async () => {
		const directory = await temporaryDir();
		await mkdir(join(directory, "s", ".next-page"), { recursive: true });
		await mkdir(join(directory, "s", "b"), { recursive: true });
		await writeFile(
			join(directory, "s", "b", "p005-t1-1-abcdef12.md"),
			"# p005\n",
		);

		expect(await nextPageNumber({ dir: directory, sessionId: "s" })).toBe(6);
	});

	it("ignores files that are not page files", async () => {
		const directory = await temporaryDir();
		await writePage(onePage(turn(entry(1, "user", "hello"))), {
			dir: directory,
			sessionId: "s",
			branchLeafId: "b",
		});
		await writeFile(join(directory, "s", "b", "p009-notes.md"), "foreign");
		await writeFile(join(directory, "s", "b", "index-001.md"), "index");

		expect(await nextPageNumber({ dir: directory, sessionId: "s" })).toBe(2);
	});
});

describe("index reference parsing", () => {
	it("reads page numbers out of an index file body", () => {
		const text = [
			"## Pages",
			"- 更早的历史：旧 …",
			"  When checking 早期 2 组（p001-p252）, read `/x/index-001.md`",
			"- 旧",
			"  When checking 旧, read `/pages/p001-t1-2-abcdef12.md`",
			"  When checking 新, read `/pages/p002-t3-4-abcdef12.md`",
		].join("\n");

		expect(pageNumbersIn(text)).toEqual([1, 2]);
	});

	it("reads an index number from a path in either separator style", () => {
		expect(indexNumberOf("/pages/session0/leaf0001/index-012.md")).toBe(12);
		expect(indexNumberOf("C:\\pages\\session0\\leaf0001\\index-1000.md")).toBe(
			1000,
		);
		expect(indexNumberOf("/pages/session0/leaf0001/index-0001.md")).toBe(1);
		expect(indexNumberOf("/pages/session0/leaf0001/other.md")).toBeUndefined();
		expect(
			indexNumberOf("/pages/session0/leaf0001/myindex-001.md"),
		).toBeUndefined();
		expect(
			indexNumberOf("/pages/session0/leaf0001/index-99.md"),
		).toBeUndefined();
	});
});

describe("nextIndexNumber", () => {
	it("keeps counting past the three-digit range", async () => {
		const directory = await temporaryDir();
		await mkdir(join(directory, "s", "b"), { recursive: true });
		await writeFile(join(directory, "s", "b", "index-1000.md"), "index");

		expect(
			await nextIndexNumber({
				dir: directory,
				sessionId: "s",
				branchLeafId: "b",
			}),
		).toBe(1001);
	});
});

describe("readPageListEntry", () => {
	it("reads the page number, range and task back", async () => {
		const directory = await temporaryDir();
		const page = onePage(
			turn(
				entry(140, "user", "任务"),
				entry(142, "bash", "x", { tool: "pnpm test", exitCode: 1 }),
			),
		);
		const path = await writePage(page, {
			dir: directory,
			sessionId: "s",
			branchLeafId: "b",
		});

		expect(await readPageListEntry(path)).toMatchObject({
			number: 1,
			from: 140,
			to: 142,
			task: "任务",
		});
	});

	it("does not report an unreadable page as missing", async () => {
		const path = join(await temporaryDir(), "p001-t1-1-abcdef12.md");
		vi.mocked(readFile).mockRejectedValueOnce(
			Object.assign(new Error("denied"), { code: "EACCES" }),
		);
		await expect(readPageListEntry(path)).rejects.toThrow("denied");
	});

	it("returns undefined for a missing or malformed page", async () => {
		const directory = await temporaryDir();
		const standard = join(directory, "p001-t1-1-abcdef12.md");
		const other = join(directory, "random.md");
		await writeFile(standard, "not a page\n");
		await writeFile(other, "# p001\ntask: x\n\n## t1  user\nx\n");

		expect(
			await readPageListEntry(join(directory, "p002-t1-1-abcdef12.md")),
		).toBeUndefined();
		expect(await readPageListEntry(standard)).toBeUndefined();
		expect(await readPageListEntry(other)).toBeUndefined();
	});

	it("reads the page file once per list entry", async () => {
		const directory = await temporaryDir();
		const path = join(directory, "p001-t1-1-abcdef12.md");
		await writeFile(path, "# p001\ntask: task\n\n## t1  user\ntask\n");
		const read = vi.mocked(readFile).mockClear();

		await readPageListEntry(path);

		expect(read.mock.calls).toEqual([[path, "utf8"]]);
	});

	it("ignores continued user fragments and metadata when rebuilding anchors", async () => {
		const directory = await temporaryDir();
		const path = await writePage(
			onePage(
				turn(
					entry(1, "user", "续卷", { part: 2 }),
					entry(2, "other", ""),
					entry(3, "user", "就用 turn_end\nEsc 如何处理？", { part: 1 }),
				),
			),
			{ dir: directory, sessionId: "s", branchLeafId: "b" },
		);
		expect(await readPageListEntry(path)).toMatchObject({
			anchors: ["就用 turn_end Esc 如何处理？"],
			tools: [],
		});
	});

	it("reconstructs anchors and tool names from a page file", async () => {
		const directory = await temporaryDir();
		const path = await writePage(
			onePage(
				turn(
					entry(1, "user", "开始写代码"),
					entry(2, "bash", "ok", { tool: "pnpm test" }),
					entry(3, "user", "配置校验"),
				),
			),
			{ dir: directory, sessionId: "s", branchLeafId: "b" },
		);

		expect(await readPageListEntry(path)).toEqual({
			number: 1,
			from: 1,
			to: 3,
			task: "配置校验",
			anchors: ["开始写代码", "配置校验"],
			tools: ["bash"],
		});
	});
});

describe("cleanExpiredPages", () => {
	it("keeps the high-water mark when cleaning a page left before the counter update", async () => {
		const dir = await temporaryDir();
		const target = { dir, sessionId: "s" };
		const branch = join(dir, "s", "b");
		await mkdir(branch, { recursive: true });
		const orphan = join(branch, "p008-t1-1-abcdef12.md");
		await writeFile(orphan, "partial commit");
		await utimes(orphan, new Date(0), new Date(0));

		expect(
			await cleanExpiredPages(target, 7, { entryIds: ["b"], references: [] }),
		).toBe(1);
		expect(await nextPageNumber(target)).toBe(9);
	});

	it("does not reuse cleaned page numbers after counter corruption", async () => {
		const dir = await temporaryDir();
		const target = { dir, sessionId: "s", branchLeafId: "b" };
		const plan = onePage(turn(entry(1, "user", "old")));
		const path = await writePage({ ...plan, number: 19 }, target);
		await utimes(path, new Date(0), new Date(0));
		expect(
			await cleanExpiredPages(target, 7, { entryIds: ["b"], references: [] }),
		).toBe(1);

		const counter = join(dir, "s", ".next-page");
		await writeFile(counter, "corrupt");
		expect(await nextPageNumber(target)).toBe(20);
		await writeFile(counter, "2");
		expect(await nextPageNumber(target)).toBe(20);
	});

	it("repairs a corrupt cleanup floor from the main counter before deleting", async () => {
		const dir = await temporaryDir();
		const target = { dir, sessionId: "s", branchLeafId: "b" };
		const path = await writePage(
			onePage(turn(entry(1, "user", "old"))),
			target,
		);
		await utimes(path, new Date(0), new Date(0));
		const counter = join(dir, "s", ".next-page");
		await writeFile(counter, "20");
		await writeFile(join(dir, "s", ".next-page-floor"), "invalid");

		expect(await nextPageNumber(target)).toBe(20);
		expect(
			await cleanExpiredPages(target, 7, { entryIds: ["b"], references: [] }),
		).toBe(1);
		await rm(counter);
		expect(await nextPageNumber(target)).toBe(20);
	});

	it("does not clean another session's leaf under the same eight-character prefix", async () => {
		const dir = await temporaryDir();
		const target = { dir, sessionId: "12345678-a", branchLeafId: "mine" };
		const foreign = await writePage(onePage(turn(entry(1, "user", "other"))), {
			dir,
			sessionId: "12345678-b",
			branchLeafId: "theirs",
		});
		await utimes(foreign, new Date(0), new Date(0));

		expect(
			await cleanExpiredPages(target, 7, {
				entryIds: ["mine"],
				references: [],
			}),
		).toBe(0);
		expect(await readFile(foreign, "utf8")).toContain("other");
	});

	it("checks index-only references before deleting any expired pages", async () => {
		const dir = await temporaryDir();
		const target = { dir, sessionId: "s", branchLeafId: "b" };
		const page = await writePage(
			onePage(turn(entry(1, "user", "indexed"))),
			target,
		);
		await utimes(page, new Date(0), new Date(0));
		const orphan = join(dir, "s", "b", "p002-t5-6-12345678.md");
		await writeFile(orphan, "unreferenced");
		await utimes(orphan, new Date(0), new Date(0));
		const index = join(dir, "s", "b", "index-001.md");
		const options = { entryIds: ["b"], references: [index] };

		await expect(cleanExpiredPages(target, 7, options)).rejects.toMatchObject({
			code: "ENOENT",
		});
		expect(await stat(orphan)).toBeDefined();
		await writeFile(index, "");
		await expect(cleanExpiredPages(target, 7, options)).rejects.toThrow(
			"index-001.md",
		);
		expect(await stat(page)).toBeDefined();
		expect(await stat(orphan)).toBeDefined();

		const child = join(dir, "s", "b", "index-002.md");
		const nav = renderNavigation([
			{ path: child, from: 1, to: 1, depth: 0, count: 1, topic: "indexed" },
		]);
		await writeFile(index, nav);
		await expect(cleanExpiredPages(target, 7, options)).rejects.toMatchObject({
			code: "ENOENT",
		});
		expect(await stat(orphan)).toBeDefined();

		await writeFile(child, nav);
		await expect(cleanExpiredPages(target, 7, options)).rejects.toThrow(
			"invalid index depth",
		);
		expect(await stat(orphan)).toBeDefined();

		await writeFile(child, `When checking history, read ${page}\n`);
		await writeFile(index, nav.split("\n")[0] ?? "");
		await expect(cleanExpiredPages(target, 7, options)).rejects.toThrow(
			"invalid archive index",
		);
		expect(await stat(orphan)).toBeDefined();
		await writeFile(index, nav.replace("# Compact index", "# RAM index"));
		expect(await cleanExpiredPages(target, 7, options)).toBe(1);
		await expect(stat(orphan)).rejects.toMatchObject({ code: "ENOENT" });
		expect(await readFile(page, "utf8")).toContain("indexed");
	});

	it("removes expired pages but keeps the page counter and fresh pages", async () => {
		const directory = await temporaryDir();
		const target = { dir: directory, sessionId: "s", branchLeafId: "b" };
		const oldPath = await writePage(
			onePage(turn(entry(1, "user", "old"))),
			target,
		);
		const freshPath = await writePage(
			{ ...onePage(turn(entry(2, "user", "fresh"))), number: 2 },
			target,
		);
		const now = Date.now();
		await utimes(
			oldPath,
			new Date(now - 8 * 86_400_000),
			new Date(now - 8 * 86_400_000),
		);

		expect(
			await cleanExpiredPages(target, 7, {
				entryIds: ["b"],
				references: [],
				now,
			}),
		).toBe(1);
		expect(await stat(oldPath).catch(() => undefined)).toBeUndefined();
		expect(await stat(freshPath)).toBeDefined();
		expect(await readFile(join(directory, "s", ".next-page"), "utf8")).toBe(
			"3",
		);
		expect(await nextPageNumber({ dir: directory, sessionId: "s" })).toBe(3);
	});

	it("seals pages preferentially at user-turn boundaries when splitByUserTurn is enabled", () => {
		const turns = [
			turn(entry(1, "user", "task A"), entry(2, "assistant", "a".repeat(200))),
			turn(entry(3, "assistant", "b".repeat(200))),
			turn(entry(4, "user", "task B"), entry(5, "assistant", "c".repeat(200))),
		];
		const pages = planPages(turns, {
			minTokens: 80,
			maxTokens: 500,
			maxBytes: 49_152,
			splitByUserTurn: true,
		});
		expect(pages).toHaveLength(2);
		expect(pages[0]?.from).toBe(1);
		expect(pages[0]?.to).toBe(3);
		expect(pages[1]?.from).toBe(4);
		expect(pages[1]?.to).toBe(5);
	});

	it("isolates tool cleanup across sessions sharing a prefix and rejects corrupt files", async () => {
		const target = { dir: await temporaryDir(), sessionId: "session0-A" };
		const other = { ...target, sessionId: "session0-B" };
		const spec = {
			toolName: "bash",
			direction: "output",
			content: "ok",
		} as const;
		const file = await prepareToolFile(spec, other);
		expect((await prepareToolFile(spec, target)).path).not.toBe(file.path);
		await writePreparedToolFile(file);
		await utimes(file.path, 1, 1);
		expect(
			await cleanExpiredPages(target, 1, { entryIds: [], references: [] }),
		).toBe(0);
		expect(await readFile(file.path, "utf8")).toBe(file.content);
		await writeFile(file.path, "damaged");
		await expect(writePreparedToolFile(file)).rejects.toThrow(
			"archive content conflict",
		);
		expect(await readFile(file.path, "utf8")).toBe("damaged");
	});

	it("stores tool files under tools/<toolName>/<hash8>.md idempotently and cleans expired unreferenced ones", async () => {
		const directory = await temporaryDir();
		const target = { dir: directory, sessionId: "session01" };
		const kept = await prepareToolFile(
			{
				toolName: "bash",
				direction: "output",
				target: "pnpm test",
				content: "line1\nline2",
			},
			target,
		);
		const orphan = await prepareToolFile(
			{
				toolName: "write",
				direction: "input",
				target: "src/a.ts",
				field: "content",
				content: "export const a = 1;",
			},
			target,
		);
		const keptPath = await writePreparedToolFile(kept);
		// 字节一致时可以重复提交。
		expect(await writePreparedToolFile(kept)).toBe(keptPath);
		expect([...toolRelPathsIn(keptPath)]).toEqual([kept.relPath]);
		const orphanPath = await writePreparedToolFile(orphan);
		expect(keptPath.replaceAll("\\", "/")).toMatch(
			/\/session0\/[0-9a-f]{16}\/tools\/bash\/[0-9a-f]{8}\.md$/,
		);
		expect(await nextPageNumber(target)).toBe(1);

		const now = Date.now();
		const old = new Date(now - 8 * 86_400_000);
		await utimes(keptPath, old, old);
		await utimes(orphanPath, old, old);

		const removed = await cleanExpiredPages(target, 7, {
			entryIds: [],
			references: [kept.relPath],
			now,
		});
		expect(removed).toBe(1);
		expect(await stat(keptPath)).toBeDefined();
		expect(await stat(orphanPath).catch(() => undefined)).toBeUndefined();
		// Windows JSON.stringify 转义后的双反斜杠路径同样可被 GC 提取。
		expect([
			...toolRelPathsIn(
				JSON.stringify({
					content:
						"When checking x, read `C:\\tmp\\s\\tools\\write\\deadbeef.md`",
				}),
			),
		]).toEqual(["tools/write/deadbeef.md"]);
	});
});
