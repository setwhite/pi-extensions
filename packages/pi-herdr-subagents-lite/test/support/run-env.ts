import { mkdtempSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPiChild } from "../../src/extension/pi-child.ts";
import type { HerdrClient } from "../../src/herdr/index.ts";
import type { ChildLaunch } from "../../src/run/child.ts";
import {
	createRunService,
	type Envelope,
	type EnvelopeHandler,
	type RunRecord,
} from "../../src/run/index.ts";
import { type FakeClient, fakeClient } from "./fake-client.ts";

export interface RunEnv {
	runsDir: string;
	sessionsDir: string;
	fake: FakeClient;
	service: ReturnType<typeof createRunService>;
	batches: Envelope[][];
	problems: string[];
	/** 落盘次数：验证被接管后不再写 run.json。 */
	persists: { count: number };
}

const dirs: string[] = [];

export async function cleanupRuns(): Promise<void> {
	const pending = dirs
		.splice(0)
		.map((dir) => rm(dir, { recursive: true, force: true }));
	await Promise.all(pending);
}

export interface RunOptions {
	cwd?: string;
	maxConcurrent?: number;
	interruptGraceMs?: number;
	aggregateWindowMs?: number;
	/** 包一层客户端，用来观察 run 传下去的信号；底层调用仍走 fake。 */
	wrapClient?: (client: HerdrClient) => HerdrClient;
	excludeTools?: string[];
	workspaceId?: string;
	/** 复用另一套 run 服务（另一个父会话）的两棵树，用来验证跨会话隔离。 */
	runsDir?: string;
	sessionsDir?: string;
	/** 固定目录名的随机源，让 runKey 断言不依赖真实随机数。 */
	random?: () => number;
	/** 0 关闭卡死提醒；测试会调小。 */
	stallWarnMs?: number;
	/** 子进程命令 adapter；测试可换 kind 验证注入。 */
	child?: ChildLaunch;
	/** 跨进程所有权校验：测试用来模拟「校验前一刻被接管」。 */
	isSuperseded?: (record: RunRecord) => Promise<boolean>;
}

export function setupRun(options: RunOptions = {}): RunEnv {
	const runsDir =
		options.runsDir ?? mkdtempSync(join(tmpdir(), "pi-herdr-run-"));
	const sessionsDir =
		options.sessionsDir ?? mkdtempSync(join(tmpdir(), "pi-herdr-sessions-"));
	// 复用别人的两棵树时不重复登记，否则 cleanup 会对同一目录并发 rm。
	if (options.runsDir === undefined) {
		dirs.push(runsDir);
	}
	if (options.sessionsDir === undefined) {
		dirs.push(sessionsDir);
	}
	const fake = fakeClient();
	const batches: Envelope[][] = [];
	const problems: string[] = [];
	const persists = { count: 0 };
	const service = createRunService({
		cwd: options.cwd,
		client: options.wrapClient?.(fake.client) ?? fake.client,
		child: options.child ?? createPiChild(),
		runsDir,
		sessionsDir,
		maxConcurrent: options.maxConcurrent ?? 16,
		excludeTools: options.excludeTools ?? ["ask"],
		summaryMaxChars: 40,
		aggregateWindowMs: options.aggregateWindowMs ?? 0,
		interruptGraceMs: options.interruptGraceMs ?? 50,
		stallWarnMs: options.stallWarnMs ?? 0,
		workspaceId: options.workspaceId,
		emptyResultGraceMs: 120,
		random: options.random,
		isSuperseded: options.isSuperseded,
		onRecordChange: () => {
			persists.count += 1;
		},
		onProblem: (message) => problems.push(message),
	});
	const collect: EnvelopeHandler = (batch) => {
		batches.push(batch);
	};
	service.onBatch(collect);
	return { runsDir, sessionsDir, fake, service, batches, problems, persists };
}

/** 只按 run 目录写：目录名是 runKey，测试不该再自己拼。 */
export async function writeResult(
	runDir: string,
	result: Record<string, unknown>,
): Promise<void> {
	await mkdir(runDir, { recursive: true });
	await writeFile(join(runDir, "result.json"), JSON.stringify(result));
}
