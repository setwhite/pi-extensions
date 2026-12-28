import type {
	ExtensionAPI,
	ExtensionFactory,
} from "@earendil-works/pi-coding-agent";

function numberOf(raw: string | undefined): number {
	const value = Number.parseInt(raw ?? "0", 10);
	return Number.isFinite(value) && value > 0 ? value : 0;
}

/** 分到名额的子代理同时是上级：两侧都装，它自己的子代理没完就不算做完。 */
async function loadRole(pi: ExtensionAPI, env: NodeJS.ProcessEnv) {
	const depth = numberOf(env.PI_SUBAGENT_DEPTH);
	const slots = numberOf(env.PI_SUBAGENT_SLOTS);
	const runDir = env.PI_SUBAGENT_RUN_DIR;
	if (depth < 1) {
		const { loadMain } = await import("./extension/index.ts");
		return (await loadMain(pi, env)).start;
	}
	const { createChildExtension } = await import("./child/index.ts");
	if (slots < 1 || !runDir) {
		await createChildExtension({ runDir, depth })(pi);
		return;
	}
	const { loadMain } = await import("./extension/index.ts");
	const main = await loadMain(pi, env, { depth, slots, runDir });
	// 先装主侧：同一个 turn_end 里先取走孙代的结果，再判断还有没有没完的。
	await createChildExtension({ runDir, depth, pending: main.pending })(pi);
	return main.start;
}

const extension: ExtensionFactory = (pi) => {
	// 工厂也会在不启动会话的命令里运行。会话切换时复用已装配的一侧。
	let role: ReturnType<typeof loadRole> | undefined;
	pi.on("session_start", async (event, ctx) => {
		role ??= loadRole(pi, process.env);
		await (await role)?.(event, ctx);
	});
};

export default extension;
