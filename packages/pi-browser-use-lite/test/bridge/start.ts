import { Bridge } from "../../src/bridge/index.ts";
import { HOST_VERSION } from "../../src/config/index.ts";
import { FETCH_BLOCKED_PORTS } from "../helpers/listen.ts";

/**
 * 起一座桥。`port` 传 0 时由系统分配，并避开 fetch 的 bad port：
 * 系统动态端口段可能落在名单里（Windows 本机 1024–15000），抽到就关掉重开一个。
 * @param {{ port?: number, holdMs?: number }} [options]
 * @returns {Promise<Bridge>}
 */
export async function startBridge({
	port = 0,
	holdMs,
}: {
	port?: number;
	holdMs?: number;
} = {}): Promise<Bridge> {
	for (let attempt = 0; attempt < 20; attempt++) {
		const bridge = new Bridge({ port, holdMs, hostVersion: HOST_VERSION });
		await bridge.start();
		const assigned = Number(new URL(bridge.url).port);
		if (port !== 0 || !FETCH_BLOCKED_PORTS.has(assigned)) return bridge;
		await bridge.stop();
	}
	throw new Error("could not get a port that node fetch accepts");
}
