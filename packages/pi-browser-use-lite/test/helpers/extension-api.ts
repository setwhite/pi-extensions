import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AgentToolResult,
	ExtensionAPI,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { vi } from "vitest";
import { Bridge } from "../../src/bridge/index.ts";
import { BridgeError } from "../../src/protocol/index.ts";

const dirs: string[] = [];

/** 每个用例独立的 agent 目录；config 为 undefined 时不写文件（全默认值）。 */
export function useConfig(config?: unknown): string {
	const dir = mkdtempSync(join(tmpdir(), "pi-browser-lite-"));
	dirs.push(dir);
	if (config !== undefined) {
		mkdirSync(join(dir, "pi-browser-use-lite"), { recursive: true });
		writeFileSync(
			join(dir, "pi-browser-use-lite", "config.json"),
			JSON.stringify(config),
			"utf-8",
		);
	}
	vi.stubEnv("PI_CODING_AGENT_DIR", dir);
	return dir;
}

/** 清掉 `useConfig` 建的目录并还原环境变量。放进各测试文件的 `afterEach`。 */
export function cleanupConfig(): void {
	vi.unstubAllEnvs();
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
}

export interface FakeApi {
	api: ExtensionAPI;
	registered: ToolDefinition[];
	/** 当前活动集：注册时按 `defaultActive` 初始化，之后跟着 `setActiveTools` 变。 */
	activeTools: string[];
	/** 一条已注册命令的注册项，用来读 `getArgumentCompletions`。 */
	commandOptions: (
		name: string,
	) => Parameters<ExtensionAPI["registerCommand"]>[1] | undefined;
	/** 跑一条已注册的命令，返回它 `ui.notify` 打印的文本。 */
	runCommand: (name: string, args: string) => Promise<string>;
	/** 触发 `session_start`。 */
	startup: (
		id?: string,
		reason?: "startup" | "reload" | "new" | "fork" | "resume",
	) => Promise<void>;
	/** 触发 `session_shutdown`。 */
	shutdown: (
		reason?: "reload" | "quit" | "new" | "fork" | "resume",
	) => Promise<void>;
}

/** 命令对话框的默认返回值与可选 UI 开关，测试 attach 时可覆盖。 */
export interface FakeApiOptions {
	hasUI?: boolean;
	setStatus?: (key: string, text: string | undefined) => void;
	select?: (title: string, options: string[]) => Promise<string | undefined>;
	confirm?: (title: string, message: string) => Promise<boolean>;
}

/** 只记注册项、命令与 session 事件的假 `ExtensionAPI`。 */
export function fakeApi(options: FakeApiOptions = {}): FakeApi {
	let sessionId = "s1";
	const hasUI = options.hasUI ?? false;
	const setStatus = options.setStatus ?? vi.fn();
	const registered: ToolDefinition[] = [];
	const activeTools: string[] = [];
	const commands = new Map<string, (args: string) => Promise<string>>();
	const commandOptions = new Map<
		string,
		Parameters<ExtensionAPI["registerCommand"]>[1]
	>();
	const startups: Array<(...args: unknown[]) => unknown> = [];
	const shutdowns: Array<(...args: unknown[]) => unknown> = [];
	const api = {
		registerTool: (tool: ToolDefinition) => {
			registered.push(tool);
			if (tool.defaultActive !== false) activeTools.push(tool.name);
		},
		getActiveTools: () => [...activeTools],
		setActiveTools: (names: string[]) => {
			activeTools.splice(0, activeTools.length, ...names);
		},
		// 签名取自 SDK：它改了这里就跟着红，不用手抄。
		registerCommand: (
			name: string,
			command: Parameters<ExtensionAPI["registerCommand"]>[1],
		) => {
			commandOptions.set(name, command);
			const { handler } = command;
			commands.set(name, async (args) => {
				const printed: string[] = [];
				const ctx = {
					hasUI,
					sessionManager: { getSessionId: () => sessionId },
					ui: {
						setStatus,
						notify: (text: string) => void printed.push(text),
						select: options.select ?? (async () => undefined),
						confirm: options.confirm ?? (async () => false),
					},
				} as unknown as Parameters<typeof handler>[1];
				await handler(args, ctx);
				return printed.join("\n");
			});
		},
		on: (event: string, handler: (payload: unknown) => void) => {
			if (event === "session_start") startups.push(handler);
			if (event === "session_shutdown") shutdowns.push(handler);
			return () => {};
		},
	};
	return {
		api: api as unknown as ExtensionAPI,
		registered,
		activeTools,
		commandOptions: (name) => commandOptions.get(name),
		runCommand: async (name, args) => {
			const run = commands.get(name);
			if (run === undefined) throw new Error(`no command registered: ${name}`);
			return await run(args);
		},
		startup: async (id = "s1", reason = "startup") => {
			sessionId = id;
			for (const handler of startups)
				await handler(
					{ type: "session_start", reason },
					{
						hasUI,
						ui: { setStatus },
						sessionManager: { getSessionId: () => id },
					},
				);
		},
		shutdown: async (reason = "quit") => {
			for (const handler of shutdowns)
				await handler(
					{ type: "session_shutdown", reason },
					{
						sessionManager: { getSessionId: () => sessionId },
						hasUI,
						ui: { notify: notifyMock, setStatus },
					},
				);
		},
	};
}

/**
 * 让桥不真的绑端口：起桥即成功、发命令即以 `bridge_unreachable` 拒绝。
 * 入口层测试只想看策略是否放行，不该占 17318，也不该依赖本机有没有装扩展。
 * `connected` 决定 `describe` 报扩展连没连上；`/chrome on` 不再看它。
 */
export function stubBridge({
	connected = false,
}: {
	connected?: boolean;
} = {}): void {
	const status = {
		mode: "server" as const,
		url: "http://127.0.0.1:17318",
		connected,
		queuedCommands: 0,
		pendingCommands: 0,
	};
	vi.spyOn(Bridge.prototype, "start").mockResolvedValue(undefined);
	vi.spyOn(Bridge.prototype, "describe").mockResolvedValue(status);
	vi.spyOn(Bridge.prototype, "waitForFirstPoll").mockResolvedValue(status);
	vi.spyOn(Bridge.prototype, "send").mockRejectedValue(
		new BridgeError(
			"bridge_unreachable",
			"the bridge is not running (stopped)",
		),
	);
}

/** 会话结束等路径会往 ui.notify 说话，测试靠它断言。 */
export const notifyMock = vi.fn();

/** 工具上下文里执行器只用到会话 id，其余成员测试不碰。 */
const FAKE_CTX = {
	sessionManager: { getSessionId: () => "s1" },
	ui: { notify: notifyMock },
} as never;

export function callTool(
	tool: ToolDefinition,
	params: unknown = {},
): Promise<AgentToolResult<unknown>> {
	return tool.execute(
		"call-1",
		params as never,
		undefined,
		undefined,
		FAKE_CTX,
	);
}
