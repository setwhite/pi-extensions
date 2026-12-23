import type { HerdrClient } from "../herdr/index.ts";
import type { Envelope, RunService } from "../run/index.ts";
import type { MainDeps } from "./main.ts";

export function createSessionRuns(
	deps: MainDeps,
	stageSettlement: (envelope: Envelope) => Promise<void>,
	onProblem: (message: string) => void,
	cwd?: string,
) {
	let active = true;
	let opening: Promise<RunService> | undefined;
	let runtime: { client: HerdrClient; service: RunService } | undefined;

	function assertActive(): void {
		if (!active) throw new Error("subagent session has ended");
	}

	async function open(): Promise<RunService> {
		const { createRunService, pruneAgedDirs } = await import("../run/index.ts");
		assertActive();
		const { config } = deps;
		const runsDir = deps.runsDir();
		const sessionsDir = deps.sessionsDir();
		const now = Date.now();
		await Promise.all([
			pruneAgedDirs(runsDir, config.runRetentionMs, now),
			pruneAgedDirs(sessionsDir, config.runRetentionMs, now),
		]);
		assertActive();
		const client = await deps.createClient();
		if (!active) client.close();
		assertActive();

		const service = createRunService({
			client,
			cwd,
			child: deps.child,
			runsDir,
			sessionsDir,
			maxConcurrent: config.maxConcurrent,
			excludeTools: config.excludeTools,
			summaryMaxChars: config.summaryMaxChars,
			// 合并通知前先持久化结算，不在 run 服务里等窗口。
			aggregateWindowMs: 0,
			interruptGraceMs: config.interruptGraceMs,
			stallWarnMs: config.stallWarnMs,
			...(deps.workspaceId === undefined
				? {}
				: { workspaceId: deps.workspaceId }),
			onProblem,
			stageSettlement,
		});
		runtime = { client, service };
		return service;
	}

	return {
		get(): Promise<RunService> {
			assertActive();
			opening ??= open().catch((error: unknown) => {
				opening = undefined;
				throw error;
			});
			return opening;
		},
		owns(envelope: Envelope): boolean {
			const current = runtime?.service.inspect(envelope.id)[0];
			return (
				current !== undefined &&
				current.runKey === envelope.runKey &&
				current.status !== "cancelled"
			);
		},
		shutdown() {
			active = false;
			const closing = runtime;
			runtime = undefined;
			closing?.service.shutdown();
			return closing;
		},
	};
}
