import type { AskModel } from "./model.ts";

/** 只读环境变量：agent 目录跟着 PI_CODING_AGENT_DIR，home 兜底用 USERPROFILE。 */
export interface HostEnv {
	PI_CODING_AGENT_DIR?: string | undefined;
	HOME?: string | undefined;
	USERPROFILE?: string | undefined;
}

/** 装配选项：环境、模型桥、git 快照与时钟全部可注入，生产装配在 index.ts。 */
export interface ExtensionOptions {
	env: HostEnv;
	ask?: AskModel;
	gitStatus?: (cwd: string) => Promise<string | undefined>;
	now?: () => number;
}
