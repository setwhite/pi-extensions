import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as sdk from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import todo from "../../src/index.ts";
import { replayTasks } from "../../src/plan/index.ts";

it("resumes imported work, advances the active task and preserves the untouched tail", async () => {
	const first = "在 Windows 上验证浏览器桥和配套扩展";
	const second = "核对 npm 发布包里的 browser-extension 目录";
	const last = "更新中英文安装说明";
	const done = "跑全仓 pnpm check";
	await withLivePi(
		sdk,
		{ extensions: [todo], tools: ["todo"] },
		async (session) => {
			await session.bindExtensions({});
			const manager = session.sessionManager;
			await writeFile(
				join(manager.getCwd(), "list.md"),
				`# 浏览器扩展发布\n- [x] ${done}\n- [-] ${first}\n- [ ] ${second}\n- [ ] ${last}\n`,
			);
			await session.prompt("/todos import list.md");
			expect(replayTasks(manager.getBranch())[1]).toEqual({
				content: first,
				status: "in_progress",
			});
			await session.prompt(
				"Windows 上重载完已经连通了。我在查要发到 npm 的包里到底带没带那个目录。用 todo 工具同步之前那份发布清单：把'在 Windows 上验证浏览器桥和配套扩展'标为完成，'核对 npm 发布包里的 browser-extension 目录'标为进行中，其余两项不变。不要清空清单，保留全部四项和原来的措辞。还有什么没开始？",
			);
			expect(session.messages).toContainEqual(
				expect.objectContaining({
					role: "toolResult",
					toolName: "todo",
					isError: false,
				}),
			);
			expect(replayTasks(manager.getBranch())).toEqual([
				{ content: done, status: "completed" },
				{ content: first, status: "completed" },
				{ content: second, status: "in_progress" },
				{ content: last, status: "pending" },
			]);
			expect(session.getLastAssistantText()).toMatch(/安装说明|文档/);
			await session.prompt(
				"更正一下，刚才连上的是旧版，新版还没验。先暂停查包，我回去重验连接。把清单改回来：'在 Windows 上验证浏览器桥和配套扩展'重新标为进行中，'核对 npm 发布包里的 browser-extension 目录'改回待办，其他两项不变。",
			);
			await session.prompt("/todos export");
			const cwd = manager.getCwd();
			const files = (await readdir(cwd)).filter(
				(file) => file.startsWith("todo-") && file.endsWith(".md"),
			);
			expect(files).toHaveLength(1);
			const exported = files[0];
			if (!exported) throw new Error("Missing handoff");
			const rows = (await readFile(join(cwd, exported), "utf8"))
				.split(/\r?\n/)
				.filter((line) => line.startsWith("- ["));
			expect(rows).toEqual([
				`- [x] ${done}`,
				`- [-] ${first}`,
				`- [ ] ${second}`,
				`- [ ] ${last}`,
			]);
			await session.prompt("/todos clear");
			expect(replayTasks(manager.getBranch())).toEqual([]);
			await session.prompt(`/todos import ${exported}`);
			expect(replayTasks(manager.getBranch())).toEqual([
				{ content: done, status: "completed" },
				{ content: first, status: "in_progress" },
				{ content: second, status: "pending" },
				{ content: last, status: "pending" },
			]);
		},
	);
});
