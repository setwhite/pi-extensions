// 真 herdr、真 pi、真模型：图由模型自己画，树由子代理自己长，父进程换人后接得回来。
import { existsSync } from "node:fs";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { type Envelope, listRunMetas } from "../../src/protocol/index.ts";
import { useE2e } from "./fixture.ts";
import { waitFor } from "./process.ts";

const CI =
	"看 .github/workflows/ci.yml，Windows 上跑测试用的 Node 主版本和每个包的测试 worker 上限";
const PUBLISH = "看 .github/workflows/npm-publish.yml，发布时用的 Node 主版本";

interface Call {
	action?: string;
	id?: string;
	after?: string[];
}

/** 会话里模型发出的子代理调用、收到的通知和最后一段回答。 */
function transcript(file: string) {
	const calls: Call[] = [];
	const notices: string[] = [];
	const replies: string[] = [];
	let answer = "";
	if (!existsSync(file)) return { calls, notices, replies, answer };
	for (const entry of SessionManager.open(file).getEntries()) {
		if (entry.type === "custom_message") {
			notices.push(String(entry.content));
			answer = ""; // 派活时说的话不是答案。
		}
		if (entry.type === "message" && entry.message.role === "toolResult")
			replies.push(
				entry.message.content
					.map((block) => (block.type === "text" ? block.text : ""))
					.join(""),
			);
		if (entry.type !== "message" || entry.message.role !== "assistant")
			continue;
		answer = "";
		for (const block of entry.message.content) {
			if (block.type === "text") answer += block.text;
			if (block.type === "toolCall" && block.name === "subagent")
				calls.push(block.arguments as Call);
		}
		if (entry.message.stopReason !== "stop") answer = "";
	}
	return { calls, notices, replies, answer };
}

describe("live: topology", () => {
	const e2e = useE2e();

	it("模型把有先后的活一次排成图，中间结果不回到主会话", async () => {
		const env = e2e();
		const file = await env.openPi(
			"root",
			`用子代理帮我核对两份工作流，不要自己读文件。一个${CI}，另一个${PUBLISH}。两边都查完后，由第三个子代理根据它们的结果写一段对比，三个数字都要有，它也不用再读文件。最后把那段对比转给我。`,
		);
		const done = await waitFor(
			() => {
				const seen = transcript(file);
				return seen.notices.length > 0 && seen.answer !== "" ? seen : null;
			},
			"root to answer",
			300_000,
		);
		console.log(JSON.stringify(done, null, 1));
		const spawns = done.calls.filter(({ action }) => action === "spawn");
		expect(spawns).toHaveLength(3);
		const last = spawns.find(({ after }) => after?.length);
		expect(last?.after).toHaveLength(2);
		expect(done.notices).toHaveLength(1);
		expect(done.notices[0]).toContain(`[subagent ${last?.id}] done`);
		for (const fact of [/22/, /24/, /\b2\b|2 个|为 2/])
			expect(done.answer).toMatch(fact);
	}, 320_000);

	it("分到名额的子代理自己再派人，等它们都完了才算完，pane 全部收掉", async () => {
		const env = e2e();
		const delivered: Envelope[] = [];
		const fleet = await env.openFleet("tree", delivered);
		await fleet.spawn({
			id: "lead",
			subagents: 2,
			objective: `把下面两件事分给两个子代理并行做，你自己不要读文件，等它们都回来再汇总成一句话：1. ${CI}。2. ${PUBLISH}。`,
		});
		const settled = await waitFor(
			() => delivered[0],
			"lead to settle",
			300_000,
		);
		console.log(JSON.stringify(settled, null, 1));
		const inner = (await listRunMetas(env.runsDir)).filter(
			(meta) => meta.env.PI_SUBAGENT_DEPTH === "2",
		);
		expect(settled).toMatchObject({ id: "lead", status: "done" });
		expect(inner).toHaveLength(2);
		expect(settled.summary).toMatch(/22/);
		expect(settled.summary).toMatch(/24/);
		for (const { paneId } of inner)
			if (paneId) expect(await env.paneStatus(paneId)).toBeUndefined();
		await fleet.close();
	}, 320_000);

	it("父进程中途换掉，结果和排队的下游都接得回来", async () => {
		const env = e2e();
		const lost: Envelope[] = [];
		const first = await env.openFleet("handover", lost);
		await first.spawn({ id: "facts", objective: `${PUBLISH}，只回答数字。` });
		await first.spawn({
			id: "double",
			after: ["facts"],
			objective: "把上游给出的数字乘以 2，只回答结果，不要读文件。",
		});
		await first.shutdown();

		const delivered: Envelope[] = [];
		const second = await env.openFleet("handover", delivered);
		const settled = await waitFor(() => delivered[0], "double", 240_000);
		console.log(JSON.stringify(settled, null, 1));
		expect(settled).toMatchObject({ id: "double", status: "done" });
		expect(settled.summary).toContain("48");
		expect(lost).toEqual([]);
		await second.close();
		expect(env.problems).toEqual([]);
	}, 280_000);
});
