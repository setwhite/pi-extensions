import { getAgentDir } from "@earendil-works/pi-coding-agent";
import {
	fleetDir,
	fleetsDir,
	loadConfigAsync,
	outboxFile,
	runsDir,
	sessionsDir,
} from "../config/index.ts";
import { fleetPath } from "../protocol/index.ts";
import { registerMain } from "./main.ts";
import { createPiChild } from "./pi-child.ts";
import type { ExtensionRegistrar } from "./types.ts";

export type {
	AgentMessage,
	ExtensionRegistrar,
	SendOptions,
	SessionContext,
} from "./types.ts";

export interface MainEnv {
	HERDR_SOCKET_PATH?: string;
	HERDR_ENV?: string;
	HERDR_WORKSPACE_ID?: string;
}

/** 本进程自己就是子代理，但上级分了名额给它。 */
export interface NestedRole {
	depth: number;
	/** 上级分来的名额，代替配置里的并发上限。 */
	slots: number;
	/** 账本放在这里，上级才找得到孙代的 pane。 */
	runDir: string;
}

export type { MainRole } from "./main.ts";

export async function loadMain(
	pi: ExtensionRegistrar,
	env: MainEnv,
	nested?: NestedRole,
) {
	const directory = getAgentDir();
	const loaded = await loadConfigAsync(directory);
	const config =
		nested === undefined ? loaded : { ...loaded, maxConcurrent: nested.slots };
	return registerMain(pi, {
		config,
		createClient: async () => {
			const socket = env.HERDR_SOCKET_PATH;
			if (socket === undefined || socket === "") {
				throw new Error(
					"HERDR_SOCKET_PATH is not set; run pi inside a herdr pane",
				);
			}
			const { createHerdrClient, socketEndpoint } = await import(
				"../herdr/index.ts"
			);
			return createHerdrClient(socketEndpoint(socket));
		},
		runsDir: () => runsDir(directory),
		sessionsDir: () => sessionsDir(directory),
		fleetsDir: () => fleetsDir(directory),
		fleetFile: (sessionId) =>
			fleetPath(nested?.runDir ?? fleetDir(directory, sessionId)),
		outboxFile: () => outboxFile(directory),
		child: createPiChild({
			guidance: config.guidance.request_input,
			toolName: config.toolName,
			depth: (nested?.depth ?? 0) + 1,
		}),
		inHerdr: env.HERDR_ENV === "1",
		...(env.HERDR_WORKSPACE_ID === undefined
			? {}
			: { workspaceId: env.HERDR_WORKSPACE_ID }),
	});
}
