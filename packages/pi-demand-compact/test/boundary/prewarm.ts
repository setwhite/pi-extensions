import { existsSync } from "node:fs";
import { join } from "node:path";
import type {
	AgentBeforeSettleEventResult,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import { expect, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import {
	PrewarmController,
	type PrewarmStream,
} from "../../src/prewarm/index.ts";
import { append, type Host, setup, USAGE } from "./host.ts";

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
): ReturnType<PrewarmStream> {
	return {
		result: async () => {
			if (gate) await gate;
			return {
				role: "assistant",
				content: [{ type: "text", text }],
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

export async function twoReadyPrewarms(
	options: {
		budgetTokens?: number;
		minPageTokens?: number;
		stream?: PrewarmStream;
		signal?: AbortSignal;
	} = {},
) {
	const { manager, host, configPath, pagesDir } = await setup({
		hotZone: 300,
		...(options.budgetTokens === undefined
			? {}
			: { index: { budgetTokens: options.budgetTokens } }),
		minPageTokens: options.minPageTokens ?? 400,
		signal: options.signal,
	});
	prewarmEntries(manager);
	const firstLeaf = manager.getLeafId();
	if (firstLeaf === null) throw new Error("missing first leaf");
	const firstDir = join(
		pagesDir,
		manager.getSessionId().slice(0, 8),
		firstLeaf.slice(0, 8),
	);
	const stream = vi.fn(options.stream ?? twoDirectoryAnswers());
	createWiring({ configPath, prewarm: { stream } })(host.api);

	await finishPrewarm(host);
	append(manager, [
		{ kind: "user", tokens: 100 },
		{ kind: "assistant", tokens: 100 },
	]);
	await finishPrewarm(host);
	expect(stream).toHaveBeenCalledTimes(2);
	expect(existsSync(pagesDir)).toBe(false);
	return { manager, host, pagesDir, firstDir };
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
