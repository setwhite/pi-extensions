import type { Bridge } from "../bridge/index.ts";

/** 本会话的 key：扩展按它分 target 台账。 */
export function sessionKeyOf(ctx: {
	sessionManager: { getSessionId(): string };
}): string {
	return ctx.sessionManager.getSessionId();
}

/**
 * 扩展此刻连没连着。client 模式本地看不到扩展：轮询打在 owner 那边，
 * `bridge.connected` 在本进程永远是 false，得由 describe 去问 owner。
 */
export async function extensionConnected(bridge: Bridge): Promise<boolean> {
	if (bridge.connected) return true;
	return (await bridge.describe()).connected;
}
