import type {
	AgentMessage,
	ExtensionRegistrar,
	SendOptions,
	SessionContext,
} from "../../src/extension/index.ts";

type Handler = (event: unknown, ctx: SessionContext) => unknown;

/** 默认宿主会话身份：outbox 按它分账，测多会话时用 setSessionId 换。 */
export const MAIN_SESSION_ID = "session-main";

export interface FakePi {
	pi: ExtensionRegistrar;
	tools: Array<{ name: string; description?: string }>;
	messages: Array<{ message: AgentMessage; options: SendOptions | undefined }>;
	notifications: Array<{ message: string; type: string | undefined }>;
	ctx: SessionContext;
	commands: Map<string, (args: string, ctx: SessionContext) => Promise<void>>;
	statuses: Array<string | undefined>;
	fire(
		event:
			| "session_start"
			| "session_shutdown"
			| "turn_end"
			| "agent_start"
			| "agent_settled",
		payload: unknown,
	): Promise<unknown[]>;
	/** 换宿主会话身份：模拟另一个 pi 会话在同一份 outbox 上跑。 */
	setSessionId(id: string): void;
}

export function fakePi(): FakePi {
	const tools: FakePi["tools"] = [];
	const messages: FakePi["messages"] = [];
	const notifications: FakePi["notifications"] = [];
	const commands: FakePi["commands"] = new Map();
	const statuses: FakePi["statuses"] = [];
	const handlers = new Map<string, Handler[]>();
	let sessionId = MAIN_SESSION_ID;
	const ctx: SessionContext = {
		ui: {
			notify(message: string, type?: "info" | "warning" | "error") {
				notifications.push({ message, type });
			},
			setStatus(_key: string, text: string | undefined) {
				statuses.push(text);
			},
		},
		sessionManager: {
			getSessionId: () => sessionId,
		},
	};

	const pi = {
		on(event: string, handler: Handler) {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
		},
		registerTool(tool: { name: string; description?: string }) {
			tools.push(tool);
		},
		registerCommand(
			name: string,
			{ handler }: Parameters<ExtensionRegistrar["registerCommand"]>[1],
		) {
			commands.set(name, handler);
		},
		sendMessage(message: AgentMessage, options?: SendOptions) {
			messages.push({ message, options });
		},
	};

	return {
		pi: pi as unknown as ExtensionRegistrar,
		tools,
		messages,
		notifications,
		commands,
		statuses,
		ctx,
		setSessionId(id) {
			sessionId = id;
		},
		async fire(event, payload) {
			const results: unknown[] = [];
			for (const handler of handlers.get(event) ?? []) {
				results.push(await handler(payload, ctx));
			}
			return results;
		},
	};
}
