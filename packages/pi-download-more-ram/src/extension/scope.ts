import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { pruneColdPages } from "../cold-page/index.ts";
import type { PrewarmCoordinator } from "../compaction/index.ts";
import {
	agentDir as agentDirectory,
	type Config,
	loadConfig,
} from "../config/index.ts";
import {
	createSummarizer,
	reasonOf,
	type Summarizer,
} from "../summary/index.ts";
import { createModelBridge, type UsageCapture } from "./bridge.ts";
import { gitStatus } from "./git.ts";
import type { HostRegistrar } from "./host.ts";
import { askViaRegistry } from "./model.ts";
import type { ExtensionOptions } from "./options.ts";
import { createWarmCoordinator } from "./prewarm-plan.ts";
import { routingIdOf } from "./routing.ts";
import { recordingComplete } from "./warm-usage.ts";

/** 一个会话的全部壳：配置、健康状态、预热协调器与取消信号。 */
export interface SessionScope {
	readonly generation: number;
	readonly config: Config;
	readonly agentDir: string;
	readonly sessionId: string;
	/** 后台调用的路由键：由 sessionId 派生，会话内稳定。 */
	readonly routingId: string;
	readonly cwd: string;
	readonly signal: AbortSignal;
	/** 正式压缩的健康熔断：只由压缩自己的失败推进。 */
	readonly summarizer: Summarizer;
	/** 预热自己的健康熔断：投机性失败绝不能把正式压缩打进冷却。 */
	readonly warmSummarizer: Summarizer;
	readonly warm: PrewarmCoordinator;
	/** 当前 turn_end 预热登记阶段（只包到 warm.request 完成，不等模型返回）。 */
	planning: Promise<void>;
	/** 未配模型的提醒已经弹过：自动路径每会话只提醒一次。 */
	reminded: boolean;
	readonly now: () => number;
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
		binding.configError = reasonOf(error);
		ctx.ui.notify(`pi-download-more-ram: ${binding.configError}`, "error");
		return undefined;
	}
	binding.configError = undefined;

	const now = binding.options.now ?? Date.now;
	const sessionId = ctx.sessionManager.getSessionId();
	const routingId = routingIdOf(sessionId);
	const bridge = createModelBridge(
		binding.options.ask ?? askViaRegistry,
		ctx,
		config.summarizer.reasoning,
		routingId,
	);
	const summarizer = createSummarizer({
		config,
		complete: bridge.complete,
		now,
	});
	const warmSummarizer = createSummarizer({
		config,
		complete: recordingComplete(bridge, binding.host),
		now,
	});
	const controller = new AbortController();
	const warm = createWarmCoordinator(config, warmSummarizer);
	const cwd = ctx.cwd;
	const scope: SessionScope = {
		generation,
		config,
		agentDir: directory,
		sessionId,
		routingId,
		cwd,
		signal: controller.signal,
		summarizer,
		warmSummarizer,
		warm,
		planning: Promise.resolve(),
		reminded: false,
		now,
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
