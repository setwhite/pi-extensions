import type {
	ExtensionAPI,
	ExtensionFactory,
} from "@earendil-works/pi-coding-agent";

function depthOf(raw: string | undefined): number {
	const value = Number.parseInt(raw ?? "0", 10);
	return Number.isFinite(value) && value > 0 ? value : 0;
}

async function loadRole(
	pi: ExtensionAPI,
	depth: number,
	runDir: string | undefined,
) {
	if (depth >= 1) {
		const { createChildExtension } = await import("./child/index.ts");
		await createChildExtension({ runDir, depth })(pi);
		return;
	}
	const { loadMain } = await import("./extension/index.ts");
	return loadMain(pi, process.env);
}

const extension: ExtensionFactory = (pi) => {
	const depth = depthOf(process.env.PI_SUBAGENT_DEPTH);
	const runDir = process.env.PI_SUBAGENT_RUN_DIR;
	// 工厂也会在不启动会话的命令里运行。会话切换时复用已装配的一侧。
	let role: ReturnType<typeof loadRole> | undefined;
	pi.on("session_start", async (event, ctx) => {
		role ??= loadRole(pi, depth, runDir);
		await (await role)?.(event, ctx);
	});
};

export default extension;
