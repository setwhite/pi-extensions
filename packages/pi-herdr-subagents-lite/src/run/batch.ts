import type { Envelope } from "../protocol/index.ts";
import type { BatchState } from "./state.ts";

/** 多个子代理同一窗口内的结算合并成一条投递，避免打断主代理节奏。 */
export function enqueue(state: BatchState, envelope: Envelope): void {
	if (state.stopped) {
		return;
	}
	state.pending.push(envelope);
	// 窗口 0 就是立即投递：短命 CLI 收尾时没有别的句柄，timer 一 unref 进程就先退了。
	if (state.aggregateWindowMs <= 0) {
		flushBatch(state);
		return;
	}
	if (state.batchTimer !== undefined) {
		return;
	}
	state.batchTimer = setTimeout(
		() => flushBatch(state),
		state.aggregateWindowMs,
	);
	state.batchTimer.unref?.();
}

function flushBatch(state: BatchState): void {
	if (state.batchTimer !== undefined) {
		clearTimeout(state.batchTimer);
		state.batchTimer = undefined;
	}
	const batch = state.pending;
	state.pending = [];
	if (batch.length > 0) {
		state.onBatch?.(batch);
	}
}

/** 父会话已在收尾：先摘掉投递口，再丢掉等投递的信封，别往死连接写。 */
export function discardBatch(state: BatchState): void {
	state.onBatch = undefined;
	if (state.batchTimer !== undefined) {
		clearTimeout(state.batchTimer);
		state.batchTimer = undefined;
	}
	state.pending = [];
}
