import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import * as sdk from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import { createWiring } from "../../src/index.ts";
import { temporaryDir } from "../temporary-dir.ts";

it("crosses the watermark, then retrieves an unpredictable record missing from the handoff", async () => {
	const dir = await temporaryDir();
	const configPath = join(dir, "config.json");
	const pages = join(dir, "archive");
	await writeFile(
		configPath,
		JSON.stringify({
			watermark: { tokens: 2600 },
			hotZone: { tokens: 256 },
			pages: { dir: pages },
			index: { memoryTokens: 256 },
		}),
	);
	const rows = Array.from({ length: 180 }, (_, i) => ({
		key: `slot-${1000 + i}`,
		value: randomBytes(16).toString("hex"),
	}));
	const restrictReads: sdk.ExtensionFactory = (pi) => {
		pi.on("tool_call", (event) => {
			if (event.toolName !== "read")
				return { block: true, reason: "Only archive reads allowed" };
			const path = relative(pages, String(event.input.path));
			if (isAbsolute(path) || path.startsWith(".."))
				return { block: true, reason: "Only archive reads allowed" };
		});
	};
	await withLivePi(
		sdk,
		{
			extensions: [createWiring({ configPath }), restrictReads],
			tools: ["read"],
		},
		async (session) => {
			await session.bindExtensions({});
			await session.prompt(
				`Here is the warehouse manifest for a later lookup. Do not use tools yet. Acknowledge only.\n${rows.map((r) => `${r.key} ${r.value}`).join("\n")}`,
			);
			await session.prompt(
				"Phase two: wait for my lookup request. Reply READY only.",
			);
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
			expect(retained).toContain("Phase two: wait for my lookup request.");
			expect(retained).not.toContain(
				"Here is the warehouse manifest for a later lookup.",
			);
			expect(entry.summary.length).toBeLessThan(JSON.stringify(rows).length);
			const target = rows.find((row) => !context.includes(row.value));
			if (!target) throw new Error("Cold data still present in model context");
			const reads: string[] = [];
			session.subscribe((event) => {
				if (
					event.type === "tool_execution_end" &&
					event.toolName === "read" &&
					!event.isError
				)
					reads.push(JSON.stringify(event.result.content));
			});
			await session.prompt(
				`Look up ${target.key} in the warehouse manifest. Return only the exact 32-character value. Do not guess.`,
			);
			expect(reads.join("")).toContain(target.value);
			expect(session.getLastAssistantText()?.trim()).toBe(target.value);
		},
	);
});
