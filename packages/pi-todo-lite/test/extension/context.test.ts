import type { ContextEvent } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { supplyPlan } from "../../src/extension/context.ts";
import { formatTasks, type Task } from "../../src/plan/index.ts";

type Messages = ContextEvent["messages"];

const say = (role: string, timestamp: number, extra = {}) =>
	({ role, timestamp, content: [], ...extra }) as unknown as Messages[number];
const shown = (tasks: Task[], timestamp: number) =>
	say("toolResult", timestamp, {
		toolName: "todo",
		content: [{ type: "text", text: formatTasks(tasks) }],
	});
const open: Task[] = [
	{ content: "a", status: "completed" },
	{ content: "b", status: "pending" },
];
const done: Task[] = [{ content: "a", status: "completed" }];

describe("supplyPlan", () => {
	it("后续回合只在补充之后追加，已发送的前缀不变", () => {
		const first = [say("compactionSummary", 90), say("user", 10)];
		const later = [...first, say("assistant", 100), say("user", 110)];
		const snapshot = { tasks: open, at: 5 };
		const before = supplyPlan(first, snapshot, "todo");
		const after = supplyPlan(later, snapshot, "todo");
		expect(before?.map((m) => m.role)).toEqual([
			"compactionSummary",
			"custom",
			"user",
		]);
		expect(after?.slice(0, 3)).toEqual(before);
	});

	it("不插进工具调用与它的结果之间", () => {
		const call = [say("user", 1), say("assistant", 2), say("toolResult", 9)];
		const snapshot = { tasks: open, at: 5 };
		const before = supplyPlan(call, snapshot, "todo");
		expect(before?.map((m) => m.role)).toEqual([
			"user",
			"assistant",
			"toolResult",
			"custom",
		]);
		expect(
			supplyPlan([...call, say("assistant", 10)], snapshot, "todo")?.slice(
				0,
				4,
			),
		).toEqual(before);
	});

	it("脚本里提交过的表算看过，之后有变化才补充", () => {
		const nested = say("toolResult", 9, {
			toolName: "codemode",
			nestedCalls: {
				complete: true,
				calls: [
					{ id: "1/1", name: "todo", status: "ok", arguments: { tasks: open } },
					{ id: "1/2", name: "todo", status: "error", arguments: {} },
				],
			},
		});
		expect(
			supplyPlan([nested], { tasks: open, at: 5 }, "todo"),
		).toBeUndefined();
		expect(supplyPlan([nested], { tasks: done, at: 5 }, "todo")).toHaveLength(
			2,
		);
	});

	it("做完后清空的表不再提示；没做完就清空的要更正", () => {
		const cleared = { tasks: [], at: 5 };
		expect(supplyPlan([shown(done, 1)], cleared, "todo")).toBeUndefined();
		expect(supplyPlan([shown(open, 1)], cleared, "todo")).toHaveLength(2);
	});
});
