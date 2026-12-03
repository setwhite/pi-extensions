import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

function depthOf(raw: string | undefined): number {
	const value = Number.parseInt(raw ?? "0", 10);
	return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * 组合根只做入口分流：深度 >= 1 动态加载子侧入口，否则加载 pi 主壳。
 * 两侧不互相 import，子进程因此不会加载 herdr Socket 客户端与 run 状态机。
 */
const extension: ExtensionFactory = async (pi) => {
	const depth = depthOf(process.env.PI_SUBAGENT_DEPTH);
	if (depth >= 1) {
		const { createChildExtension } = await import("./child/index.ts");
		await createChildExtension({
			runDir: process.env.PI_SUBAGENT_RUN_DIR,
			depth,
		})(pi);
		return;
	}
	const { createMainExtension } = await import("./extension/index.ts");
	await createMainExtension(process.env)(pi);
};

export default extension;
