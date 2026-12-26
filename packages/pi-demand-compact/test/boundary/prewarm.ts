import type {
	AgentBeforeSettleEventResult,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import { expect, vi } from "vitest";
import {
	PrewarmController,
	type PrewarmStream,
} from "../../src/prewarm/index.ts";
import { append, type Host, USAGE } from "./host.ts";

export const USAGE_HELPER = USAGE;

export function prewarmEntries(manager: SessionManager): string[] {
	return append(manager, [
		{ kind: "user", tokens: 100 },
		{ kind: "assistant", tokens: 100 },
		{ kind: "user", tokens: 100 },
		{ kind: "assistant", tokens: 100 },
		{ kind: "user", tokens: 100 },
		{ kind: "assistant", tokens: 100 },
	]);
}

export function answer(
	text: string,
	gate?: Promise<void>,
	note = "模型摘要",
): ReturnType<PrewarmStream> {
	return {
		result: async () => {
			if (gate) await gate;
			return {
				role: "assistant",
				content: [{ type: "text", text: `${text}\n## Working state\n${note}` }],
				api: "anthropic-messages",
				provider: "fake",
				model: "model",
				usage: USAGE,
				stopReason: "stop",
				timestamp: 1,
			};
		},
	} as unknown as ReturnType<PrewarmStream>;
}

export function pendingAnswer(): ReturnType<PrewarmStream> {
	return {
		result: () => new Promise(() => undefined),
	} as unknown as ReturnType<PrewarmStream>;
}

function llmMessages(): Parameters<NonNullable<PrewarmStream>>[1]["messages"] {
	return [{ role: "user", content: "主会话", timestamp: 1 }];
}

export function endTurn(host: Host) {
	return host.fire("turn_end", {
		context: { llmMessages: llmMessages() },
		message: { role: "assistant" },
		outcome: "completed",
	});
}

/** 预热用例模拟尚未到 1,000 水位线的先前一轮。 */
export async function startPrewarm(host: Host) {
	const tokens = host.usage.tokens;
	host.usage.tokens = 900;
	try {
		return await endTurn(host);
	} finally {
		host.usage.tokens = tokens;
	}
}

export function twoDirectoryAnswers(
	first = "p001 uuuu",
	second = "p002 xxxx",
): PrewarmStream {
	const hints = [first, second];
	return () => answer(hints.shift() ?? "");
}

export async function finishPrewarm(host: Host) {
	const start = vi.spyOn(PrewarmController.prototype, "start");
	try {
		await startPrewarm(host);
		expect(await start.mock.results[0]?.value).toMatchObject({ kind: "ready" });
	} finally {
		start.mockRestore();
	}
}

export async function turnCompaction(host: Host) {
	const [result] = (await endTurn(host)) as [AgentBeforeSettleEventResult];
	const entry = result?.entries?.find((entry) => entry.type === "compaction");
	if (entry?.type !== "compaction") throw new Error("missing turn compaction");
	return entry;
}

export async function settleCompaction(host: Host) {
	const [result] = (await host.fire("agent_before_settle", {
		outcome: "completed",
	})) as [AgentBeforeSettleEventResult];
	const compaction = result?.entries?.find(
		(entry) => entry.type === "compaction",
	);
	if (compaction?.type !== "compaction") throw new Error("missing compaction");
	return compaction;
}

export async function appendSettledCompaction(
	host: Host,
	manager: SessionManager,
) {
	const compaction = await settleCompaction(host);
	manager.appendCompaction(
		compaction.summary,
		compaction.firstKeptEntryId,
		1_500,
		compaction.details,
		true,
		compaction.usage,
	);
	return compaction;
}
