import { writeFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import * as sdk from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import { createWiring } from "../../src/index.ts";
import { temporaryDir } from "../temporary-dir.ts";

import { upstreamChangelog, upstreamReference } from "./upstream.ts";

it("recovers the release and upstream link for a user symptom after a 64K handoff", async () => {
	const dir = await temporaryDir();
	const configPath = join(dir, "config.json");
	const pages = join(dir, "archive");
	await writeFile(
		configPath,
		JSON.stringify({
			watermark: { tokens: 65_536 },
			hotZone: { tokens: 8_192 },
			pages: { dir: pages },
			index: { memoryTokens: 256 },
			prewarm: { waitMs: 120_000 },
		}),
	);
	// The published Pi changelog, not generated filler or a developer's session.
	const changelog = await upstreamChangelog();
	const corpus = changelog.slice(0, changelog.indexOf("\n## [", 300_000));
	expect(corpus.length).toBeGreaterThanOrEqual(300_000);
	const questions = [
		{
			symptom: "我在 Windows 用 Tabby，右键粘贴有时一份内容进去两遍。",
			issue: "12406",
		},
		{
			symptom: "扩展在异步命令里更新输入框，得再按一下键才看得到新内容。",
			issue: "12295",
		},
		{
			symptom: "换编辑器以后发出去的不是粘贴的正文，而是那个方括号占位符。",
			issue: "10146",
		},
		{
			symptom:
				"扩展在会话开始时只关掉自己的工具，恢复会话后先前按需加载的 MCP 工具也没了。",
			issue: "11996",
		},
	].map((q) => ({ ...q, ...upstreamReference(corpus, q.issue) }));
	const request =
		"我们在评估 Pi 升级。先读这份上游变更记录，帮我挑出最影响扩展维护者的三项变化。只看这份材料，不查外网。";
	const followUp =
		"我们主要在 Windows 上开发。把刚才的建议整理成一份简短的冒烟检查清单，先不要动项目。";
	const allowedTools = new Set(["read", "grep", "ls"]);
	const restrictReads: sdk.ExtensionFactory = (pi) => {
		pi.on("tool_call", (event) => {
			if (!allowedTools.has(event.toolName))
				return { block: true, reason: "Only archive inspection allowed" };
			const raw = (event.input as { path?: unknown }).path;
			if (typeof raw !== "string" || raw === "")
				return { block: true, reason: "Archive path required" };
			const path = relative(pages, raw);
			if (isAbsolute(path) || path.startsWith(".."))
				return { block: true, reason: "Only archive inspection allowed" };
		});
	};
	await withLivePi(
		sdk,
		{
			extensions: [createWiring({ configPath }), restrictReads],
			tools: ["read", "grep", "ls"],
		},
		async (session) => {
			await session.bindExtensions({});
			await session.prompt(`${request}\n\n${corpus}`);
			await session.prompt(followUp);
			const entry = session.sessionManager
				.getBranch()
				.findLast((item) => item.type === "compaction");
			if (entry?.type !== "compaction")
				throw new Error("No automatic compaction");
			expect(entry.details).toMatchObject({ kind: "pi-demand-compact" });
			expect(entry.usage?.output).toBeGreaterThan(0);
			expect(entry.summary).toContain("## Working state");
			const context = JSON.stringify(session.messages);
			const retained = JSON.stringify(
				session.messages.filter((m) => m.role === "user"),
			);
			expect(retained).toContain(followUp);
			expect(retained).not.toContain(request);
			expect(entry.summary.length).toBeLessThan(corpus.length);
			const question = questions.find((q) => !context.includes(q.issue));
			if (!question) throw new Error("All issue numbers already in handoff");
			const { version, url } = question;
			const retrievals: string[] = [];
			session.subscribe((event) => {
				if (
					event.type === "tool_execution_end" &&
					allowedTools.has(event.toolName) &&
					!event.isError
				)
					retrievals.push(JSON.stringify(event.result.content));
			});
			await session.prompt(
				`${question.symptom}刚才那份记录里提到过吗？帮我定位最早明确修复它的版本和上游修复链接，方便我转给同事。`,
			);
			const answer = session.getLastAssistantText() ?? "";
			expect(retrievals.join("")).toContain(url);
			expect(answer).toContain(url);
			expect(answer).toContain(version);
		},
	);
});
