import type { Fleet } from "../fleet/index.ts";
import type { HerdrClient } from "../herdr/index.ts";
import { type Envelope, errorText, readFleet } from "../protocol/index.ts";
import type { MainDeps } from "./main.ts";

export interface SessionFleetInput {
	/** 本会话的账本文件。 */
	file: string;
	cwd?: string;
	deliver(envelope: Envelope): Promise<void>;
	onProblem(message: string): void;
	onChange(fleet: Fleet): void;
}

/** 一个会话的 fleet：第一次用到才连 herdr，会话换掉后不再打开。 */
export function createSessionFleet(deps: MainDeps, input: SessionFleetInput) {
	let active = true;
	let opening: Promise<Fleet> | undefined;
	let runtime: { client: HerdrClient; fleet: Fleet } | undefined;

	function assertActive(): void {
		if (!active) throw new Error("subagent session has ended");
	}

	async function open(): Promise<Fleet> {
		// 逐个加载：pi 的加载器对同一模块的并发 import() 会交出还没就绪的模块。
		const { openFleet } = await import("../fleet/index.ts");
		const { pruneAgedDirs } = await import("../run/index.ts");
		assertActive();
		const { config } = deps;
		const runsDir = deps.runsDir();
		const sessionsDir = deps.sessionsDir();
		const now = Date.now();
		await Promise.all(
			[runsDir, sessionsDir, deps.fleetsDir()].map((dir) =>
				pruneAgedDirs(dir, config.runRetentionMs, now),
			),
		);
		assertActive();
		const client = await deps.createClient();
		if (!active) client.close();
		assertActive();
		const fleet: Fleet = await openFleet({
			client,
			file: input.file,
			cwd: input.cwd,
			child: deps.child,
			runsDir,
			sessionsDir,
			maxConcurrent: config.maxConcurrent,
			excludeTools: config.excludeTools,
			summaryMaxChars: config.summaryMaxChars,
			interruptGraceMs: config.interruptGraceMs,
			stallWarnMs: config.stallWarnMs,
			...(deps.workspaceId === undefined
				? {}
				: { workspaceId: deps.workspaceId }),
			onProblem: input.onProblem,
			deliver: input.deliver,
			onChange: () => {
				if (runtime) input.onChange(runtime.fleet);
			},
		});
		runtime = { client, fleet };
		input.onChange(fleet);
		if (!active) {
			await fleet.shutdown();
			client.close();
		}
		assertActive();
		return fleet;
	}

	function get(): Promise<Fleet> {
		assertActive();
		opening ??= open().catch((error: unknown) => {
			opening = undefined;
			throw error;
		});
		return opening;
	}

	return {
		get,
		/** 上一个进程留下的子代理可能还在跑，不等模型调用工具就接回来。 */
		async resume(): Promise<void> {
			const meta = deps.inHerdr ? await readFleet(input.file) : undefined;
			if (meta === undefined) return;
			const { hasLiveWork } = await import("../fleet/index.ts");
			if (!hasLiveWork(meta)) return;
			await get().catch((error: unknown) =>
				input.onProblem(
					`could not reconnect to subagents: ${errorText(error)}`,
				),
			);
		},
		/** 已打开的 fleet；没用过子代理时为空。 */
		get current(): Fleet | undefined {
			return runtime?.fleet;
		},
		/** 交出所有权，由调用方决定关不关子 pane。 */
		detach() {
			active = false;
			const closing = runtime;
			runtime = undefined;
			return closing;
		},
	};
}

/** 只停止观察，pane 继续跑。 */
export async function release(
	closing: { client: HerdrClient; fleet: Fleet } | undefined,
): Promise<void> {
	await closing?.fleet.shutdown();
	closing?.client.close();
}
