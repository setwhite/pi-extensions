import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { pruneColdPages } from "../cold-page/index.ts";
import type { PrewarmCoordinator } from "../compaction/index.ts";
import {
	agentDir as agentDirectory,
	type Config,
	loadConfig,
} from "../config/index.ts";
import { createSummarizer, type Summarizer } from "../summary/index.ts";
import { gitStatus } from "./git.ts";
import type { HostRegistrar } from "./host.ts";
import {
	type AskModel,
	askViaRegistry,
	createModelBridge,
	type UsageCapture,
} from "./model.ts";
import { createWarmCoordinator } from "./prewarm-plan.ts";

/** 只读环境变量：agent 目录跟着 PI_CODING_AGENT_DIR，home 兜底用 USERPROFILE。 */
export interface HostEnv {
	PI_CODING_AGENT_DIR?: string | undefined;
	HOME?: string | undefined;
	USERPROFILE?: string | undefined;
}

export interface ExtensionOptions {
	env: HostEnv;
	ask?: AskModel;
	gitStatus?: (cwd: string) => Promise<string | undefined>;
	now?: () => number;
}

/** 一个会话的全部壳：配置、健康状态、预热协调器与取消信号。 */
export interface SessionScope {
	readonly generation: number;
	readonly config: Config;
	readonly agentDir: string;
	readonly sessionId: string;
	readonly cwd: string;
	readonly signal: AbortSignal;
	readonly summarizer: Summarizer;
	readonly warm: PrewarmCoordinator;
	readonly gitStatus: () => Promise<string | undefined>;
	/** 每次压缩一份独立采集：用量归属不靠共享槽。 */
	captureUsage(): UsageCapture;
	abort(): void;
}

/** 一个 pi 实例的可变接线状态：generation 一变，旧 ctx 的一切结果都作废。 */
export interface Binding {
	readonly host: HostRegistrar;
	readonly options: ExtensionOptions;
	scope: SessionScope | undefined;
	generation: number;
	configError: string | undefined;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** 关闭当前会话壳：先 abort 在途模型与预热，再丢引用。计数由调用方决定。 */
export function invalidate(binding: Binding): void {
	binding.generation += 1;
	binding.scope?.abort();
	binding.scope = undefined;
}

/** 旧 handler 拿到的 generation 不等于当前值，说明 ctx 已失效。 */
export function stale(binding: Binding, generation: number): boolean {
	return binding.generation !== generation;
}

/**
 * session_start：读一次配置，装好摘要器与预热协调器，惰性清理一次过期冷页。
 * 配置坏了只通知用户并让自动压缩停摆，绝不让宿主崩溃。
 */
export function openScope(
	binding: Binding,
	ctx: ExtensionContext,
): SessionScope | undefined {
	invalidate(binding);
	const generation = binding.generation;
	const directory = agentDirectory(
		binding.options.env.PI_CODING_AGENT_DIR,
		binding.options.env.HOME ?? binding.options.env.USERPROFILE ?? "",
	);
	let config: Config;
	try {
		config = loadConfig(directory);
	} catch (error) {
		binding.configError = messageOf(error);
		ctx.ui.notify(`pi-download-more-ram: ${binding.configError}`, "error");
		return undefined;
	}
	binding.configError = undefined;

	const now = binding.options.now ?? Date.now;
	const bridge = createModelBridge(binding.options.ask ?? askViaRegistry, ctx);
	const summarizer = createSummarizer({
		config,
		complete: bridge.complete,
		now,
	});
	const controller = new AbortController();
	const warm = createWarmCoordinator(config, summarizer);
	const cwd = ctx.cwd;
	const scope: SessionScope = {
		generation,
		config,
		agentDir: directory,
		sessionId: ctx.sessionManager.getSessionId(),
		cwd,
		signal: controller.signal,
		summarizer,
		warm,
		gitStatus: () => (binding.options.gitStatus ?? gitStatus)(cwd),
		captureUsage: bridge.capture,
		abort: () => {
			controller.abort();
			warm.abortAll();
		},
	};
	binding.scope = scope;
	void pruneColdPages({
		agentDir: directory,
		now: now(),
		pageRetentionMs: config.storage.pageRetentionMs,
	}).catch(() => undefined);
	return scope;
}
