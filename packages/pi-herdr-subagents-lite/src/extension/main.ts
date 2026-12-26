import type { Config } from "../config/index.ts";
import type { HerdrClient } from "../herdr/index.ts";
import {
	createOutbox,
	errorText,
	OUTBOX_MAX_ENTRIES,
} from "../protocol/index.ts";
import type { ChildLaunch } from "../run/index.ts";
import { createSubagentTool } from "../tool/index.ts";
import { createDelivery, turnEndResult } from "./deliver.ts";
import { createNotificationWindow } from "./notification-window.ts";
import { createSessionRuns } from "./session-runs.ts";
import type { ExtensionRegistrar, SessionStartHandler } from "./types.ts";

export interface MainDeps {
	config: Config;
	createClient(): HerdrClient | Promise<HerdrClient>;
	child: ChildLaunch;
	runsDir(): string;
	sessionsDir(): string;
	/** 旧发件箱文件路径；protocol 在相邻目录保存新结算。 */
	outboxFile(): string;
	/** 为假时不连 Socket：只注册工具，调用回 `not_in_herdr`。 */
	inHerdr: boolean;
	/** 调用方所在的 workspace；缺省时 herdr 把新 tab 放进当前聚焦的 workspace。 */
	workspaceId?: string;
}

/** 主代理侧：控制面工具 + 结算投递 + 收尾清理。零轮询、零上下文注入。 */
export function registerMain(
	pi: ExtensionRegistrar,
	deps: MainDeps,
): SessionStartHandler {
	const { config } = deps;
	let runs: ReturnType<typeof createSessionRuns> | undefined;
	// 忙 = 宿主正在跑一个回合（含自动重试与压缩重试）；这时投递只会进它的内存队列。
	let busy = false;
	const notifications = createNotificationWindow(config.aggregateWindowMs);
	// 只投这个会话的条目。
	let sessionId = "";
	let report: (message: string) => void = () => undefined;

	const delivery = createDelivery({
		pi,
		outbox: createOutbox(deps.outboxFile()),
		policy: () => ({
			now: Date.now(),
			retentionMs: config.runRetentionMs,
			maxEntries: OUTBOX_MAX_ENTRIES,
		}),
		sessionId: () => sessionId,
		isBusy: () => busy || notifications.active,
		isCurrent: (envelope) => runs?.owns(envelope) === true,
		onAckError: (error) =>
			report(`subagent acknowledgement failed: ${errorText(error)}`),
	});

	pi.on("agent_start", () => {
		busy = true;
	});

	// 忙时 turn_end 直接插进当前工具循环；空闲与边界兜底仍走 sendMessage。
	pi.on("turn_end", (event) =>
		notifications.active
			? undefined
			: turnEndResult(delivery, event.outcome, event.entries),
	);

	pi.on("agent_settled", async () => {
		busy = false;
		await delivery.flush();
	});

	const start: SessionStartHandler = async (_event, ctx) => {
		busy = true;
		notifications.cancel();
		runs?.shutdown()?.client.close();
		runs = undefined;
		await delivery.waitForWrites();
		// 会话切换（reload / resume / fork）也走这条路径，身份跟着换。
		sessionId = ctx.sessionManager.getSessionId();
		busy = false;
		if (!config.enabled) {
			return;
		}
		report = (message) => ctx.ui.notify(message, "error");
		runs = createSessionRuns(
			deps,
			notifications.handler(delivery, report),
			report,
			ctx.cwd,
		);
		pi.registerTool(
			createSubagentTool({ config, service: runs.get, inHerdr: deps.inHerdr }),
		);
		// 进程重启后补投上次没交出去的结算；第二次启动时 outbox 已空，不会重投。
		await delivery.flush();
	};

	pi.on("session_shutdown", async (event, ctx) => {
		// 停止通知，等已收到的结算落盘；下一次 session_start 再补投。
		busy = true;
		notifications.cancel();
		const closing = runs?.shutdown();
		runs = undefined;
		try {
			await delivery.waitForWrites();
			if (
				closing === undefined ||
				!(config.closeChildrenOn as readonly string[]).includes(event.reason)
			)
				return;
			const { failed } = await closing.service.closeChildren();
			for (const failure of failed) {
				ctx.ui.notify(
					`could not close child "${failure.id}": ${failure.reason}`,
					"error",
				);
			}
		} finally {
			closing?.client.close();
		}
	});

	return start;
}
