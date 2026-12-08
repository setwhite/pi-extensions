import type { HostRegistrar } from "./host.ts";
import { bindExtension } from "./main.ts";
import type { ExtensionOptions } from "./options.ts";

export type { ExtensionOptions, HostEnv } from "./options.ts";

/**
 * 生产装配：唯一读 process.env 的地方。入口只需要一个 (host) => void，
 * 因此 src/index.ts 不 import 宿主类型，也不碰环境变量。
 */
export function createDownloadMoreRamExtension(): (host: unknown) => void {
	return createWiring({ env: process.env });
}

/** 测试装配：环境、模型、git 与时钟全部可注入，其余走真实实现。 */
export function createWiring(
	options: ExtensionOptions,
): (host: unknown) => void {
	return (host) => {
		bindExtension(host as HostRegistrar, options);
	};
}
