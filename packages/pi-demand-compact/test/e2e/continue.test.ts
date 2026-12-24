import { execFile } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import * as sdk from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import { createWiring } from "../../src/index.ts";
import { temporaryDir } from "../temporary-dir.ts";

const run = promisify(execFile);

it("continues a coding task after compaction", async () => {
	const temp = await temporaryDir();
	const configPath = join(temp, "config.json");
	const pages = join(temp, "archive");
	await writeFile(
		configPath,
		JSON.stringify({
			watermark: { tokens: 3200 },
			hotZone: { tokens: 400 },
			pages: { dir: pages },
			index: { memoryTokens: 256 },
		}),
	);
	await withLivePi(
		sdk,
		{
			extensions: [createWiring({ configPath })],
			tools: ["read", "write", "edit", "bash"],
			maxReplies: 30,
		},
		async (session) => {
			await session.bindExtensions({});
			const cwd = session.sessionManager.getCwd();

			await session.prompt(
				[
					"帮我在当前目录做一个小工具，不要引入第三方依赖。",
					"输入是 orders.json，里面是订单数组，每条有 id、customer、status、total。",
					"写一个 report.mjs：用 Node 直接运行，默认排除 status 为 cancelled 的订单，按 total 从高到低取前 3 条，输出中文表格，金额固定两位小数。",
					"再放一份包含至少 5 条订单的示例 orders.json，其中至少一条是 cancelled，方便直接 node report.mjs 验证。",
					"先完成这些，不需要写测试。",
				].join("\n"),
			);
			const files = await readdir(cwd);
			expect(files).toContain("orders.json");
			expect(files).toContain("report.mjs");

			await session.prompt(
				"先别改文件。用三句话确认一下你对筛选规则、排序和输出格式的理解，避免后面做偏。",
			);
			const answer2 = session.getLastAssistantText() ?? "";
			expect(answer2).toMatch(/cancelled/i);
			expect(answer2).toContain("3");
			expect(answer2).toMatch(/两位|2\s*位|toFixed/i);

			await session.prompt(
				"现在给 report.mjs 加一个 --status 参数：默认仍然排除 cancelled，传入 all 时不做状态筛选。只改 report.mjs，然后跑一次 node report.mjs 和一次 node report.mjs --status all 确认都没报错。",
			);
			const source = await readFile(join(cwd, "report.mjs"), "utf8");
			const out = await run("node", ["report.mjs"], { cwd });
			const all = await run("node", ["report.mjs", "--status", "all"], {
				cwd,
			});
			const compactions = session.sessionManager
				.getBranch()
				.filter((entry) => entry.type === "compaction");
			expect(compactions.length).toBeGreaterThanOrEqual(1);
			expect(compactions.at(-1)?.summary).toContain("## Working state");
			const orders = JSON.parse(
				await readFile(join(cwd, "orders.json"), "utf8"),
			);
			expect(Array.isArray(orders)).toBe(true);
			expect(
				orders.some((o: { status: string }) => o.status === "cancelled"),
			).toBe(true);
			const top = (list: { id: string; total: number }[]) =>
				[...list].sort((a, b) => Number(b.total) - Number(a.total)).slice(0, 3);
			for (const order of top(
				orders.filter((o: { status: string }) => o.status !== "cancelled"),
			))
				expect(out.stdout).toContain(String(order.id));
			for (const order of top(orders))
				expect(all.stdout).toContain(String(order.id));
			expect(all.stdout).not.toBe(out.stdout);
			expect(source).toContain("--status");

			await session.prompt(
				"不要改文件。刚才已经压缩过上下文了，请用两句话说明默认模式和 --status all 的区别，并写出示例数据里那条 cancelled 订单的 id。",
			);
			const answer4 = session.getLastAssistantText() ?? "";
			const cancelled = orders.find(
				(o: { status: string }) => o.status === "cancelled",
			);
			expect(answer4).toMatch(/cancelled/i);
			expect(answer4).toContain(String(cancelled?.id));
		},
	);
});
