import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as sdk from "@earendil-works/pi-coding-agent";
import { expect, it, onTestFinished } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import { loadConfig } from "../../src/config/index.ts";
import { createExtension } from "../../src/extension/index.ts";

it("finds an official IANA source and verifies its registration policy against the page", async () => {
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
				!/^https:\/\/(www\.)?iana\.org\//i.test(
					String("url" in event.input ? event.input.url : ""),
				)
			)
				return { block: true, reason: "Use only IANA's official HTTPS site." };
		});
	};
	await withLivePi(
		sdk,
		{ extensions: [extension], tools: [search, fetch] },
		async (session) => {
			await session.bindExtensions({});
			await session.prompt(
				`Use ${search} to find the IANA Example Domains help page on www.iana.org, then use ${fetch} on that official result. Quote the exact sentence about registration or transfer of example domains. Cite the source URL.`,
			);
			const results = session.messages.filter((m) => m.role === "toolResult");
			const found = results.find((m) => m.toolName === search && !m.isError);
			const opened = results.find((m) => m.toolName === fetch && !m.isError);
			if (!found || !opened)
				throw new Error(
					`Missing successful search or fetch: ${results.map((r) => (r.isError ? JSON.stringify(r.content).slice(0, 240) : r.toolName)).join(", ")}`,
				);
			const url = (opened.details as { url: string }).url;
			expect(results.indexOf(found)).toBeLessThan(results.indexOf(opened));
			expect(JSON.stringify(found.content)).toContain(url);
			expect(JSON.stringify(opened.content)).toMatch(
				/not available for registration or transfer/i,
			);
			expect(session.getLastAssistantText()).toMatch(
				/not available for registration or transfer/i,
			);
			expect(session.getLastAssistantText()).toContain(url);
		},
	);
});
