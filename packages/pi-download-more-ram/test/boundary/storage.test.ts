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
import type { AgentBeforeSettleEventResult } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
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
	it("reports a failed page write and commits on the next prewarm", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		prewarmEntries(manager);
		const stream = twoDirectoryAnswers(
			"p001 First topic",
			"p001 Recovered topic",
		);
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

		await rm(pagesDir, { force: true });
		await finishPrewarm(host);
		const compaction = await settleCompaction(host);
		const { pages } = compaction.details as {
			pages: { number: number; path: string }[];
		};
		expect(pages.map((page) => basename(page.path))).toEqual([
			expect.stringMatching(/^p001-/),
		]);
		expect(compaction.summary).toContain("Recovered topic");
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
										"pi-download-more-ram: page cleanup failed: rmdir: EPERM",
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
			expect(second.summary).toContain("Second topic");
			const path = oldPage.replaceAll("\\", "/");
			if (fork) expect(second.summary).not.toContain(path);
			else expect(second.summary).toContain(path);
			expect(await readFile(oldPage, "utf8")).toBe(original);
			expect((await stat(oldPage)).mtimeMs).toBe(mtimeMs);
			expect(existsSync(orphan)).toBe(retentionDays === undefined);
		},
	);

	it("keeps a page referenced only by a context edit persisted before compaction", async () => {
		const { manager, host, configPath } = await setup({ retentionDays: 7 });
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({
			configPath,
			prewarm: {
				stream: twoDirectoryAnswers("p001 实现落地", "p003 继续实现"),
			},
		})(host.api);
		await finishPrewarm(host);

		const [first] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];
		const edit = first?.entries?.find((entry) => entry.type === "context_edit");
		if (edit?.type !== "context_edit" || edit.replacement === null) {
			throw new Error("missing context edit");
		}
		const content = edit.replacement.content;
		const pointer = Array.isArray(content) ? content[0] : undefined;
		if (pointer?.type !== "text") throw new Error("missing pointer text");
		const page = /read `([^`]+)`/.exec(pointer.text)?.[1];
		if (page === undefined) throw new Error("missing page path");
		expect(first?.entries).toContainEqual(
			expect.objectContaining({ type: "compaction" }),
		);
		const original = await readFile(page, "utf8");

		// 宿主只落盘 context_edit，compaction 前中断。
		manager.appendContextEdit(edit.targetId, edit.replacement);
		const expiredAt = new Date(Date.now() - 8 * 86_400_000);
		await utimes(page, expiredAt, expiredAt);
		const orphan = join(dirname(page), "p001-t8-9-abcdef12.md");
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
