import { readSummary, writePage, writeSummary } from "../cold-page/index.ts";
import {
	createPrewarm,
	type PrewarmCoordinator,
	type PrewarmTask,
} from "../compaction/index.ts";
import type { Config } from "../config/index.ts";
import { type Summarizer, unconfiguredReminder } from "../summary/index.ts";
import { pageKey } from "./archive.ts";
import { type BranchMessage, transcriptOf } from "./branch.ts";
import { reasonOfResult } from "./reason.ts";

/**
 * 早期小阶段：从头累计到 phaseMinTokens 的前缀。够不到门槛就没有阶段任务；
 * 结果永远是分支前缀，压缩时能整段核对是否落在摘要候选里。
 */
export function phaseGroup(
	messages: readonly BranchMessage[],
	minTokens: number,
): BranchMessage[] {
	const group: BranchMessage[] = [];
	let tokens = 0;
	for (const message of messages) {
		if (message.role === "other") continue;
		group.push(message);
		tokens += message.tokens;
		if (tokens >= minTokens) return group;
	}
	return [];
}

export function groupContent(group: readonly BranchMessage[]): string {
	return group.map((message) => message.content).join("\n\n");
}

async function taskOf(
	side: PrewarmTask["side"],
	entryId: string,
	content: string,
	messages: readonly BranchMessage[],
	agentDir: string,
	sessionId: string,
): Promise<PrewarmTask> {
	const transcript = transcriptOf(messages);
	return {
		key: await pageKey(entryId, content),
		side,
		tokens: transcript.reduce((total, message) => total + message.tokens, 0),
		messages: transcript,
		// 阶段预热写 phase- 页，超大工具输出写 entry- 页：名字自带语义。
		page: {
			agentDir,
			sessionId,
			kind: side === "phase" ? "phase" : "entry",
			entryId,
			content,
		},
	};
}

/**
 * 预热协调器：产物是原件加预热缓存两份文件，主键都是条目 ID 加内容指纹。
 * 准入判定前移到这里：冷却期与熔断期一个字节都不落盘。
 * abortAll 之后协调器作废，由下一次 session_start 重建。
 */
export function createWarmCoordinator(
	config: Config,
	summarizer: Summarizer,
): PrewarmCoordinator {
	return createPrewarm({
		config,
		summarize: async (task, signal) => {
			const gate = summarizer.admit(task.side, false);
			// 未配模型的槽位失败原因直接用配置提醒：/ram-status 是唯一的排障面。
			if (gate === "unconfigured") {
				throw new Error(unconfiguredReminder(task.side));
			}
			if (gate !== "allow") throw new Error(`prewarm ${gate}`);
			await writePage(task.page);
			const result = await summarizer.summarize({
				side: task.side,
				messages: [...task.messages],
				signal,
			});
			if (result.outcome !== "ok") throw new Error(reasonOfResult(result));
			return result.record;
		},
		readCache: (task) => readSummary(task.page),
		writeCache: async (task, record) => {
			await writeSummary(task.page, record);
		},
	});
}

/** 两个门槛各管一类：超大工具输出按条，早期阶段按前缀。 */
export async function prewarmTasks(
	config: Config,
	agentDir: string,
	sessionId: string,
	messages: readonly BranchMessage[],
): Promise<PrewarmTask[]> {
	const tasks: PrewarmTask[] = [];
	const group = phaseGroup(messages, config.prewarm.phaseMinTokens);
	const first = group[0];
	if (first !== undefined) {
		tasks.push(
			await taskOf(
				"phase",
				first.id,
				groupContent(group),
				group,
				agentDir,
				sessionId,
			),
		);
	}
	for (const message of messages) {
		if (message.role !== "tool") continue;
		if (message.tokens < config.prewarm.bigToolTokens) continue;
		tasks.push(
			await taskOf(
				"tool",
				message.id,
				message.content,
				[message],
				agentDir,
				sessionId,
			),
		);
	}
	return tasks;
}
