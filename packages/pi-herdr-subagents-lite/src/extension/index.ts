import { getAgentDir } from "@earendil-works/pi-coding-agent";
import {
	loadConfigAsync,
	outboxFile,
	runsDir,
	sessionsDir,
} from "../config/index.ts";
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

export async function loadMain(pi: ExtensionRegistrar, env: MainEnv) {
	const directory = getAgentDir();
	const config = await loadConfigAsync(directory);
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
		outboxFile: () => outboxFile(directory),
		child: createPiChild({ guidance: config.guidance.request_input }),
		inHerdr: env.HERDR_ENV === "1",
		...(env.HERDR_WORKSPACE_ID === undefined
			? {}
			: { workspaceId: env.HERDR_WORKSPACE_ID }),
	});
}
