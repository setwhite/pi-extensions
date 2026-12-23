import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as sdk from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import todo from "../../src/index.ts";
import { replayTasks } from "../../src/plan/index.ts";

it("resumes imported work, advances the active task and preserves the untouched tail", async () => {
	const label = randomBytes(5).toString("hex");
	const first = `Inspect ${label}`;
	const second = "Check the report";
	const last = "Publish findings";
	await withLivePi(
		sdk,
		{ extensions: [todo], tools: ["todo"] },
		async (session) => {
			await session.bindExtensions({});
			const manager = session.sessionManager;
			await writeFile(
				join(manager.getCwd(), "list.md"),
				`- [-] ${first}\n- [ ] ${second}\n- [ ] ${last}\n`,
			);
			await session.prompt("/todos import list.md");
			expect(replayTasks(manager.getBranch())[0]).toEqual({
				content: first,
				status: "in_progress",
			});
			await session.prompt(
				"I finished the active task on my existing todo list. Update the list using the todo tool. Mark the active item complete, start the next, and keep all task names and their order exactly. Reply only with the exact name of the task I finished.",
			);
			expect(session.messages).toContainEqual(
				expect.objectContaining({
					role: "toolResult",
					toolName: "todo",
					isError: false,
				}),
			);
			expect(replayTasks(manager.getBranch())).toEqual([
				{ content: first, status: "completed" },
				{ content: second, status: "in_progress" },
				{ content: last, status: "pending" },
			]);
			expect(session.getLastAssistantText()?.trim()).toBe(first);
		},
	);
});
