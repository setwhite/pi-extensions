import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as sdk from "@earendil-works/pi-coding-agent";
import { expect, it, onTestFinished } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import { loadConfig } from "../../src/config/index.ts";
import { createExtension } from "../../src/extension/index.ts";

it("checks whether the release runner meets npm trusted publishing requirements", async () => {
	const config = loadConfig({ agentDir: sdk.getAgentDir() });
	const spillRoot = await mkdtemp(join(tmpdir(), "pi-web-live-"));
	onTestFinished(() => rm(spillRoot, { recursive: true, force: true }));
	const search = config.tools.web_search.name;
	const fetch = config.tools.web_fetch.name;
	const extension: sdk.ExtensionFactory = (pi) => {
		createExtension(pi, { ...config, spillRoot });
		pi.on("tool_call", (event) => {
			if (
				event.toolName === fetch &&
				!/^https:\/\/docs\.npmjs\.com\//i.test(
					String("url" in event.input ? event.input.url : ""),
				)
			)
				return {
					block: true,
					reason: "Only fetch public npm documentation over HTTPS.",
				};
		});
	};
	await withLivePi(
		sdk,
		{ extensions: [extension], tools: [search, fetch] },
		async (session) => {
			await session.bindExtensions({});
			await session.prompt(
				"我们准备把 GitHub Actions 发包切到 npm trusted publishing。runner 上是 Node 22.14.0、npm 11.4.2，能直接用吗？帮我查 npm 官方文档，给出两者最低版本、哪个要升，附原文和链接。不要改配置。",
			);
			const results = session.messages.filter((m) => m.role === "toolResult");
			const opened = results.find(
				(m) =>
					m.toolName === fetch &&
					!m.isError &&
					/^https:\/\/docs\.npmjs\.com\/trusted-publishers\/?(?:#.*)?$/.test(
						(m.details as { url: string }).url,
					),
			);
			if (!opened)
				throw new Error(
					`Missing successful search or fetch: ${results.map((r) => (r.isError ? JSON.stringify(r.content).slice(0, 240) : r.toolName)).join(", ")}`,
				);
			const url = (opened.details as { url: string }).url;
			const canonical = url.split("#")[0]?.replace(/\/$/, "");
			if (!canonical) throw new Error("Missing npm source URL");
			const exactLink = (s: string) =>
				s
					.match(/https:\/\/docs\.npmjs\.com\/[\w/-]*/g)
					?.some((link) => link.replace(/\/$/, "") === canonical);
			expect(
				results
					.slice(0, results.indexOf(opened))
					.some(
						(m) =>
							m.toolName === search &&
							!m.isError &&
							exactLink(JSON.stringify(m.content)),
					),
			).toBe(true);
			const source = opened.content
				.filter((b) => b.type === "text")
				.map((b) => b.text)
				.join(" ");
			const answer = session.getLastAssistantText() ?? "";
			for (const text of [source, answer]) {
				expect(text).toMatch(/npm.{0,45}\b11\.5\.1\b/is);
				expect(text).toMatch(/Node.{0,45}\b22\.14\.0\b/is);
			}
			expect(exactLink(answer)).toBe(true);
			expect(answer).toMatch(
				/(?:升级|更新|升到|升至|太低|不满足|不够).{0,25}npm|npm.{0,25}(?:升级|更新|升到|升至|太低|不满足|不够)/i,
			);
			const quote = (s: string) => s.replace(/[\s*_`]/g, "").toLowerCase();
			const requirement = quote(source).match(
				/trustedpublishingrequiresnpmcli.{0,100}?22\.14\.0/,
			);
			expect(requirement).not.toBeNull();
			expect(quote(answer)).toContain(requirement?.[0]);
		},
	);
});
