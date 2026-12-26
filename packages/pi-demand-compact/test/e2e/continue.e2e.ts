import { readFile, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import * as sdk from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import { createWiring } from "../../src/index.ts";
import { temporaryDir } from "../temporary-dir.ts";

import { runReport } from "./report.ts";
import { upstreamChangelog } from "./upstream.ts";

it("continues a coding task after compaction", async () => {
	if (!process.allowedNodeEnvironmentFlags.has("--allow-net"))
		throw new Error(
			"Use Node with network permission controls to run generated code",
		);
	const temp = await temporaryDir();
	const configPath = join(temp, "config.json");
	const pages = join(temp, "archive");
	await writeFile(
		configPath,
		JSON.stringify({
			watermark: { tokens: 8_192 },
			hotZone: { tokens: 400 },
			pages: { dir: pages },
			index: { memoryTokens: 256 },
			prewarm: { waitMs: 120_000 },
		}),
	);
	await withLivePi(
		sdk,
		{
			extensions: [
				createWiring({ configPath }),
				(pi) => {
					pi.on("tool_call", (event, ctx) => {
						const raw = "path" in event.input ? event.input.path : undefined;
						const path = typeof raw === "string" ? resolve(ctx.cwd, raw) : "";
						if (path === join(ctx.cwd, "report.mjs")) return;
						if (
							event.toolName === "read" &&
							(path === join(ctx.cwd, "CHANGELOG.md") ||
								path.startsWith(pages + sep))
						)
							return;
						return {
							block: true,
							reason: "Only edit report.mjs and read the supplied files.",
						};
					});
				},
			],
			tools: ["read", "write", "edit"],
			maxReplies: 30,
		},
		async (session) => {
			await session.bindExtensions({});
			const cwd = session.sessionManager.getCwd();

			const log = await upstreamChangelog();
			const input = join(cwd, "CHANGELOG.md");
			await writeFile(input, log);
			const releases = log.split(/^## /m).flatMap((section) => {
				const match = /^\[([\d.]+)\] - (\d{4}-\d{2}-\d{2})/m.exec(section);
				return match
					? [
							{
								version: match[1],
								date: match[2],
								breaking: /^### Breaking Changes\s*$/m.test(section),
							},
						]
					: [];
			});
			const rows = (all: boolean) =>
				releases
					.filter((r) => all || r.breaking)
					.slice(0, 3)
					.map((r) => `${r.date} ${r.version}`);
			const report = (...args: string[]) => runReport(cwd, args);
			await session.prompt(
				"我们要跟进 Pi 升级。先帮我查一下当前目录上游 CHANGELOG.md 最近几次破坏性变更，给我三个值得优先验证的扩展兼容点，标出对应版本。先不改文件。",
			);
			await session.prompt(
				"我想在发版前自动查这个。用 Node 内置模块写个 report.mjs，读取同一份日志，按原顺序列出最近三个明确带有三级标题 Breaking Changes 的正式版本，每行只放日期和版本号（YYYY-MM-DD 空格 x.y.z），方便脚本消费。只交付脚本，我来跑。",
			);
			expect(await report()).toEqual(rows(false));
			const compactions = session.sessionManager
				.getBranch()
				.filter((entry) => entry.type === "compaction");
			expect(compactions.length).toBeGreaterThanOrEqual(1);
			expect(compactions.at(-1)?.summary).toContain("## Working state");
			expect(compactions.at(-1)?.details).toMatchObject({
				kind: "pi-demand-compact",
			});
			await session.prompt(
				"也要给周报用。给脚本加 --all 模式：仍然只输出 3 行、格式不变，只是筛选范围改为包括没有 Breaking Changes 的正式版本。不带参数时的行为和条数不变。",
			);
			expect(await report("--all")).toEqual(rows(true));
			expect(await report()).toEqual(rows(false));
			expect(rows(false)).not.toEqual(rows(true));
			expect(await readFile(input, "utf8")).toBe(log);
		},
	);
});
