import { existsSync } from "node:fs";
import {
	mkdir,
	readFile,
	rm,
	rmdir,
	stat,
	utimes,
	writeFile,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import { toolPath } from "../../src/pages/index.ts";
import type { PrewarmStream } from "../../src/prewarm/index.ts";
import { append, setup } from "./host.ts";
import {
	answer,
	appendSettledCompaction,
	finishPrewarm,
	prewarmEntries,
	settleCompaction,
	startPrewarm,
	twoDirectoryAnswers,
} from "./prewarm.ts";

vi.mock(import("node:fs/promises"), { spy: true });

describe("prewarm wiring", () => {
	it("reports a failed page write and commits local pages without another model request", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		prewarmEntries(manager);
		const stream = vi.fn(() => answer("p001 First topic"));
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);

		// 提交时目标目录是普通文件，mkdir 必然失败；不依赖权限位，跨平台。
		await writeFile(pagesDir, "blocked", "utf8");
		const result = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toEqual([undefined]);
		expect(host.notifications).toMatchObject([
			{
				type: "error",
				message: expect.stringContaining("failed to write a page"),
			},
		]);
		expect(stream).toHaveBeenCalledTimes(1);

		await rm(pagesDir, { force: true });
		const compaction = await settleCompaction(host);
		expect(stream).toHaveBeenCalledTimes(1);
		const { pages } = compaction.details as {
			pages: { number: number; path: string }[];
		};
		expect(pages).toHaveLength(1);
		expect(pages.map((page) => basename(page.path))).toEqual([
			expect.stringMatching(/^p001-/),
		]);
		expect(compaction.summary).toContain(basename(pages[0]?.path ?? ""));
		expect(await readFile(pages[0]?.path ?? "", "utf8")).toContain(
			"## t1  user",
		);
	});

	it.each(["ENOTEMPTY", "EPERM"])(
		"does not cancel a successful commit when cleanup rmdir fails with %s",
		async (code) => {
			const { manager, host, configPath, pagesDir } = await setup({
				retentionDays: 7,
			});
			const [earlierLeaf] = prewarmEntries(manager);
			if (!earlierLeaf) throw new Error("missing earlier leaf");
			const emptyLeaf = join(
				pagesDir,
				manager.getSessionId().slice(0, 8),
				earlierLeaf.slice(0, 8),
			);
			await mkdir(emptyLeaf, { recursive: true });
			const removeDir = vi
				.mocked(rmdir)
				.mockRejectedValueOnce(
					Object.assign(new Error(`rmdir: ${code}`), { code }),
				);
			const stream = (() =>
				answer("p001 实现落地：页文件怎么写")) as unknown as PrewarmStream;
			createWiring({ configPath, prewarm: { stream } })(host.api);

			try {
				await startPrewarm(host);
				const [result] = await host.fire("agent_before_settle", {
					outcome: "completed",
				});
				expect(removeDir).toHaveBeenCalledWith(emptyLeaf);
				expect(result).toMatchObject({
					entries: [{ type: "compaction" }],
				});
				expect(host.notifications).toEqual(
					code === "EPERM"
						? [
								{
									type: "warning",
									message:
										"pi-demand-compact: page cleanup failed: rmdir: EPERM",
								},
							]
						: [],
				);
			} finally {
				removeDir.mockReset();
			}
		},
	);

	it.each([
		{ retentionDays: undefined, fork: false },
		{ retentionDays: 7, fork: false },
		{ retentionDays: 7, fork: true },
	])(
		"preserves referenced pages and only expires orphans (retentionDays=$retentionDays, fork=$fork)",
		async ({ retentionDays, fork }) => {
			const { manager, host, configPath } = await setup({
				hotZone: 300,
				retentionDays,
			});
			const leaf = prewarmEntries(manager).at(-1);
			if (!leaf) throw new Error("missing branch point");
			createWiring({
				configPath,
				prewarm: { stream: twoDirectoryAnswers() },
			})(host.api);
			await finishPrewarm(host);
			const first = await appendSettledCompaction(host, manager);

			const { pages } = first.details as { pages: { path: string }[] };
			const oldPage = pages[0]?.path;
			if (oldPage === undefined) throw new Error("missing first page");
			const original = await readFile(oldPage, "utf8");
			const expiredAt = new Date(Date.now() - 8 * 86_400_000);
			await utimes(oldPage, expiredAt, expiredAt);
			const { mtimeMs } = await stat(oldPage);
			const orphan = join(dirname(oldPage), "p001-t8-9-abcdef12.md");
			await writeFile(orphan, "uncommitted");
			await utimes(orphan, expiredAt, expiredAt);
			if (fork) manager.branch(leaf);

			append(manager, [
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
				{ kind: "user", tokens: 100 },
				{ kind: "assistant", tokens: 100 },
			]);
			await finishPrewarm(host);
			const second = await settleCompaction(host);
			expect(second.summary).toContain(".md` xxxx");
			const path = oldPage.replaceAll("\\", "/");
			if (fork) expect(second.summary).not.toContain(path);
			else expect(second.summary).toContain(path);
			expect(await readFile(oldPage, "utf8")).toBe(original);
			expect((await stat(oldPage)).mtimeMs).toBe(mtimeMs);
			expect(existsSync(orphan)).toBe(retentionDays === undefined);
		},
	);

	it("keeps a page referenced only by a context edit persisted before compaction", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			retentionDays: 7,
		});
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prewarm: { stream: twoDirectoryAnswers() } })(
			host.api,
		);
		const page = toolPath(
			{ dir: pagesDir, sessionId: manager.getSessionId() },
			"bash",
			"1234abcd",
		);
		const original = "archived tool result";
		await mkdir(dirname(page), { recursive: true });
		await writeFile(page, original);
		manager.appendContextEdit(ids[4] ?? "", {
			content: [{ type: "text", text: `read \`${page}\`` }],
		});
		const expiredAt = new Date(Date.now() - 8 * 86_400_000);
		await utimes(page, expiredAt, expiredAt);
		const orphan = join(dirname(page), "abcdef12.md");
		await writeFile(orphan, "uncommitted");
		await utimes(orphan, expiredAt, expiredAt);

		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		await finishPrewarm(host);
		await settleCompaction(host);

		expect(existsSync(orphan)).toBe(false);
		expect(await readFile(page, "utf8")).toBe(original);
	});
});
