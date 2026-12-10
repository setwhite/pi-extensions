import { homedir } from "node:os";
import type { GuidanceFace } from "../config/index.ts";
import {
	agentDir,
	loadConfig,
	outboxFile,
	runsDir,
	sessionsDir,
} from "../config/index.ts";
import { createHerdrClient, socketEndpoint } from "../herdr/index.ts";
import type { ChildLaunch } from "../run/index.ts";
import { registerMain } from "./main.ts";
import { createPiChild } from "./pi-child.ts";
import type { ExtensionRegistrar } from "./types.ts";

export type {
	AgentMessage,
	ExtensionRegistrar,
	SendOptions,
	SessionContext,
} from "./types.ts";

export interface ExtensionDeps {
	loadConfig(): ReturnType<typeof loadConfig>;
	createClient(): ReturnType<typeof createHerdrClient>;
	runsDir(): string;
	sessionsDir(): string;
	/** 结算落盘位置：<dataDir>/outbox.json。 */
	outboxFile(): string;
	/** 子进程命令 adapter：Core 不拼 pi 的 argv / env / kind。 */
	child: ChildLaunch;
	/** 只在 herdr pane 里为真：由入口判定，装配层与工具不再读 env。 */
	inHerdr: boolean;
	/** 调用方所在的 workspace：子代理 tab 与调用方同处一个 workspace。缺省交给 herdr 挑。 */
	workspaceId?: string;
}

/** 主代理侧装配：只注册控制面工具与投递，没有子侧代码。 */
export function createExtension(
	deps: ExtensionDeps,
): (pi: ExtensionRegistrar) => void {
	return (pi) => {
		registerMain(pi, deps);
	};
}

export interface MainEnv {
	PI_CODING_AGENT_DIR?: string;
	HERDR_SOCKET_PATH?: string;
	HERDR_ENV?: string;
	HERDR_WORKSPACE_ID?: string;
}

/** 配置只读一次：坏配置在加载时已报错，这里不再让 spawn 抛裸错。 */
function childGuidance(directory: string): GuidanceFace | undefined {
	try {
		return loadConfig(directory).guidance.request_input;
	} catch {
		return undefined;
	}
}

/**
 * pi 主壳的默认装配：读一次环境变量，保留 <agent-dir>/<package> 的向后兼容布局。
 * 子侧入口不经过这里，因此子进程不会加载 herdr Socket 客户端。
 */
export function createMainExtension(
	env: MainEnv,
): (pi: ExtensionRegistrar) => void {
	const directory = agentDir(env.PI_CODING_AGENT_DIR, homedir());
	return createExtension({
		loadConfig: () => loadConfig(directory),
		createClient: () => {
			const socket = env.HERDR_SOCKET_PATH;
			if (socket === undefined || socket === "") {
				throw new Error(
					"HERDR_SOCKET_PATH is not set; run pi inside a herdr pane",
				);
			}
			return createHerdrClient(socketEndpoint(socket));
		},
		runsDir: () => runsDir(directory),
		sessionsDir: () => sessionsDir(directory),
		outboxFile: () => outboxFile(directory),
		child: createPiChild({ guidance: childGuidance(directory) }),
		inHerdr: env.HERDR_ENV === "1",
		...(env.HERDR_WORKSPACE_ID === undefined
			? {}
			: { workspaceId: env.HERDR_WORKSPACE_ID }),
	});
}
