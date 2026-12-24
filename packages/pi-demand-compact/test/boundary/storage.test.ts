import { existsSync } from "node:fs";
import { readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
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
} from "./prewarm.ts";

describe("writes and cleanup", () => {
	it("reports a failed page write without building a local fallback", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 300,
		});
		prewarmEntries(manager);
		const stream = vi.fn(() => answer("p001 主题"));
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);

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
		const retry = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		expect(retry).toEqual([undefined]);
		expect(stream).toHaveBeenCalledTimes(1);
	});

	it("preserves referenced pages and only expires unreferenced files", async () => {
		const stream = vi
			.fn<PrewarmStream>()
			.mockReturnValueOnce(answer("p001 第一"))
			.mockReturnValueOnce(answer("p002 第二"));
		const { manager, host, configPath } = await setup({
			hotZone: 300,
			retentionDays: 7,
		});
		prewarmEntries(manager);
		createWiring({ configPath, prewarm: { stream } })(host.api);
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

		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		await finishPrewarm(host);
		const second = await settleCompaction(host);
		expect(second.summary).toContain("第二");
		expect(await readFile(oldPage, "utf8")).toBe(original);
		expect((await stat(oldPage)).mtimeMs).toBe(mtimeMs);
		expect(existsSync(orphan)).toBe(false);
	});
});
