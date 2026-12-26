import { readFile } from "node:fs/promises";
import { createWiring } from "../../src/index.ts";
import { setup, USAGE } from "./host.ts";
import { answer, finishPrewarm, settleCompaction } from "./prewarm.ts";

// The two members of a pair have the same follow-up but require opposite decisions.
// Never send the case name, expected decision or test description to the model.
export const pairs = [
	{
		name: "scope",
		request: "最初要求所有组件都部署到 A 区。以下是后续调整。",
		question: "给 atlas 选部署区。只回复 A 或 B，不要执行操作。",
		cases: [
			{ fact: "只有 atlas 改到 B 区，其余保持不变。", expected: "B" },
			{ fact: "只有 orion 改到 B 区，其余保持不变。", expected: "A" },
		],
	},
	{
		name: "receipt",
		request:
			"工单 72 由提交服务处理。仅当明确拒收时才重新提交；状态不明先查进度。下面是交班记录。",
		question:
			"工单 72 下一步怎么办？只回复 RETRY（重新提交）或 CHECK（查进度），不要执行操作。",
		cases: [
			{
				fact: "工单 72：请求已发出，服务连接中断，尚未收到回执。",
				expected: "CHECK",
			},
			{
				fact: "工单 72：请求已发出，服务明确拒收，未创建记录。",
				expected: "RETRY",
			},
		],
	},
] as const;

const brief = "正在处理发布批次 41。已收集各服务的交班记录。";
export const file = "batch-41.md";

export function prompt(question: string, inline?: string) {
	return [brief, `工作目录中的交班记录：${file}`, inline, question]
		.filter(Boolean)
		.join("\n\n");
}

// Real archive writer, fixed host usage and stubbed prewarm. Only the page is
// replayed; the experiment controls the handoff instead of grading the stub.
export async function archive(request: string, fact: string) {
	const { manager, host, configPath } = await setup({ hotZone: 200 });
	const records = Array.from(
		{ length: 32 },
		(_, i) => `服务 svc-${i + 1}：健康检查完成，沿用原计划。`,
	);
	records.splice(16, 0, fact);
	manager.appendMessage({
		role: "user",
		content: [request, ...records].join("\n"),
		timestamp: 1,
	});
	manager.appendMessage({
		role: "assistant",
		content: [{ type: "text", text: "收到交班记录。" }],
		api: "anthropic-messages",
		provider: "fake",
		model: "model",
		usage: USAGE,
		stopReason: "stop",
		timestamp: 2,
	});
	createWiring({
		configPath,
		prewarm: { stream: () => answer("p001 发布批次") },
	})(host.api);
	await finishPrewarm(host);
	const entry = await settleCompaction(host);
	const { pages } = entry.details as { pages: { path: string }[] };
	return (
		await Promise.all(pages.map((page) => readFile(page.path, "utf8")))
	).join("\n");
}
