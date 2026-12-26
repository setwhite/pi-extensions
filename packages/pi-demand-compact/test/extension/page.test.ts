import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { DEFAULTS } from "../../src/config/index.ts";
import { planPrewarmPages } from "../../src/extension/page.ts";
import type { ViewEntry } from "../../src/extension/types.ts";
import { readPageListEntry, writePreparedPage } from "../../src/pages/index.ts";
import { pageBounds } from "../../src/prewarm/evidence.ts";
import { temporaryDir } from "../temporary-dir.ts";

function entry(
	rawIndex: number,
	kind: ViewEntry["kind"],
	text: string,
): ViewEntry {
	return {
		rawIndex,
		id: String(rawIndex),
		kind,
		text,
		pageText: text,
		tokens: text.length,
	};
}

const previous = { ours: false, summary: "", groups: [], pages: [] };

it("keeps task boundaries and searchable user excerpts through cold page readback", async () => {
	const config = structuredClone(DEFAULTS);
	config.pages.minTokens = 80;
	const target = {
		dir: await temporaryDir(),
		sessionId: "s",
		branchLeafId: "b",
	};
	const { pages } = await planPrewarmPages(
		[
			entry(70, "user", "精简预热"),
			entry(71, "assistant", "完成".repeat(50)),
			entry(72, "other", ""),
			entry(73, "user", "另外，我发现一件事。\r\n\n  超过水位线怎么办？"),
			entry(74, "other", "保留有内容的条目"),
			entry(75, "assistant", "答复"),
		],
		previous,
		target,
		config,
	);
	expect(pages.map(({ entry }) => [entry.from, entry.to])).toEqual([
		[71, 72],
		[74, 76],
	]);
	const next = pages[1];
	if (!next || !("file" in next)) throw new Error("missing cold page");
	const question = "另外，我发现一件事。 超过水位线怎么办？";
	expect(next.entry).toMatchObject({
		task: question,
		anchors: [question],
		tools: [],
	});
	expect(next.file.content).not.toContain("## t73");
	expect(next.file.content).toContain("保留有内容的条目");
	expect(
		await readPageListEntry(await writePreparedPage(next.file)),
	).toMatchObject({
		task: question,
		anchors: [question],
		tools: [],
	});
});

it("renders bash exit, truncation and full output path on cold pages", async () => {
	const config = structuredClone(DEFAULTS);
	config.pages.minTokens = 1;
	const target = {
		dir: await temporaryDir(),
		sessionId: "s",
		branchLeafId: "b",
	};
	const content = [
		"$ pnpm test",
		"failed",
		"Command exited with code 2",
		"Output truncated. Full output: /tmp/full.log",
	].join("\n");
	const bash: ViewEntry = {
		...entry(9, "other", content),
		command: "pnpm test",
		exitCode: 2,
		truncated: true,
		fullOutputPath: "/tmp/full.log",
	};
	const { pages } = await planPrewarmPages([bash], previous, target, config);
	const planned = pages[0];
	if (!planned || !("file" in planned)) throw new Error("missing cold page");
	expect(planned.file.content).toContain(
		"## t10  other  pnpm test  exit=2  truncated",
	);
	expect(planned.file.content).toContain("Command exited with code 2");
	expect(planned.file.content).toContain(
		"Output truncated. Full output: /tmp/full.log",
	);
	const written = await writePreparedPage(planned.file);
	expect(await readFile(written, "utf8")).toBe(planned.file.content);
});

it("locates a cold page by the original tool output, not its generated pointer", async () => {
	const config = structuredClone(DEFAULTS);
	config.tools.maxOutputTokens = 20;
	config.index.maxAnchorChars = 8;
	const target = {
		dir: await temporaryDir(),
		sessionId: "s",
		branchLeafId: "b",
	};
	const { applyToolHints } = await planPrewarmPages(
		[
			{ ...entry(119, "assistant", "运行测试"), toolCallIds: ["call"] },
			{
				...entry(120, "toolResult", `${"日志".repeat(60)}E2E 失败2项`),
				toolName: "codemode",
				toolCallId: "call",
			},
		],
		previous,
		target,
		config,
	);
	const [first] = await applyToolHints({ "120": "首轮 E2E 测试失败" });
	if (!first || !("file" in first)) throw new Error("missing cold page");
	expect(pageBounds(first.page, config.index.maxAnchorChars)).toEqual([
		"运行测试",
		"E2E 失败2项",
	]);
	expect(first.file.content).toContain("When checking 首轮 E2E 测试失败, read");
	expect(first.file.content).not.toContain("日志");
});
