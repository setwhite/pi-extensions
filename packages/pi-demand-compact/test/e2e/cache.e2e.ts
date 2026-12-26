import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as sdk from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import { createWiring } from "../../src/index.ts";
import { PrewarmController, type Usage } from "../../src/prewarm/index.ts";
import { temporaryDir } from "../temporary-dir.ts";
import { upstreamChangelog } from "./upstream.ts";

it.skipIf(process.env.PI_E2E_CACHE !== "1")(
	"measures the live prefix before and after prewarm without compacting",
	async (test) => {
		const dir = await temporaryDir();
		const configPath = join(dir, "config.json");
		await writeFile(
			configPath,
			JSON.stringify({
				watermark: { tokens: 32768 },
				hotZone: { tokens: 24576 },
				pages: { dir: join(dir, "pages") },
				prewarm: { waitMs: 60000 },
			}),
		);
		const log = await upstreamChangelog();
		const split = log.indexOf("\n## [", 9000);
		const end = log.indexOf("\n## [", 48000);
		expect(split).toBeGreaterThan(0);
		expect(end).toBeGreaterThan(split);

		// Observe the controller through archive validation, not just the HTTP response.
		const starts = vi.spyOn(PrewarmController.prototype, "start");
		test.onTestFinished(() => {
			starts.mockRestore();
		});
		let observed = false;
		await withLivePi(
			sdk,
			{ extensions: [createWiring({ configPath })], tools: [] },
			async (session) => {
				await session.bindExtensions({});
				const usage: Usage[] = [];
				session.subscribe((event) => {
					if (
						event.type === "message_end" &&
						event.message.role === "assistant"
					)
						usage.push(event.message.usage);
				});
				await session.prompt(
					"我们在做 Pi 升级评审。先看这部分发布说明，简述最影响 Windows 用户的一项变化。\n" +
						log.slice(0, split),
				);
				expect(starts).not.toHaveBeenCalled();
				await session.prompt(
					"这是更早几版的记录。结合上面的内容，选出两个值得回归的输入问题，注明版本。\n" +
						log.slice(split, end),
				);
				expect(starts).toHaveBeenCalledTimes(1);
				const result = await starts.mock.results[0]?.value;
				if (result?.kind !== "ready")
					throw new Error(`No successful prewarm: ${result?.kind}`);
				const warm = result.artifact.usage;
				await session.prompt("把刚才的两项改写成给测试同事的简短操作清单。");
				expect(
					session.sessionManager
						.getBranch()
						.filter(
							(entry) =>
								entry.type === "compaction" || entry.type === "context_edit",
						),
				).toEqual([]);
				expect(usage).toHaveLength(3);
				const [, before, after] = usage;
				if (!before || !after) throw new Error("Missing main-turn usage");
				const samples = [before, warm, after];
				console.table(
					samples.map(({ input, cacheRead, cacheWrite, output }, i) => ({
						request: ["before", "prewarm", "after"][i],
						input,
						cacheRead,
						cacheWrite,
						output,
					})),
				);
				observed = samples.some((u) => u.cacheRead > 0 || u.cacheWrite > 0);
				if (!observed) return;
				expect(
					before.cacheRead,
					"no cache hit before prewarm; cannot establish baseline",
				).toBeGreaterThan(0);
				expect(warm.cacheRead).toBeGreaterThan(0);
				// Compare to the input that the provider actually cached, not a guessed tokenizer count.
				expect(after.cacheRead).toBeGreaterThanOrEqual(
					Math.max(before.cacheRead, warm.cacheRead) - 128,
				);
			},
		);
		if (!observed)
			test.skip("Provider reported no cache activity; result inconclusive");
	},
);
