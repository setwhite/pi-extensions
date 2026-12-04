import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** 最小 herdr 服务端：每请求一连接，回一帧就关，和真 herdr 一样。 */
export interface FakeHerdr {
	endpoint: string;
	prompts: string[];
	closedPanes: string[];
	respondWait(status: string): void;
	close(): Promise<void>;
}

interface WaitReply {
	resolve(result: unknown): void;
}

export async function startFakeHerdr(): Promise<FakeHerdr> {
	const prompts: string[] = [];
	const closedPanes: string[] = [];
	const sockets = new Set<Socket>();
	let panes = 0;
	let polls = 0;
	let pendingWait: WaitReply | undefined;
	let queuedWait: unknown;
	let closed = false;
	const endpoint =
		process.platform === "win32"
			? `\\\\.\\pipe\\agy2pi-test-${process.pid}-${Date.now()}`
			: join(tmpdir(), `agy2pi-test-${process.pid}-${Date.now()}.sock`);

	function agentInfo(status: string): unknown {
		return {
			type: "agent_info",
			agent: { agent_status: status, interactive_ready: true },
		};
	}

	function handle(socket: Socket, request: Record<string, unknown>): void {
		const method = String(request.method);
		const params = (request.params ?? {}) as Record<string, unknown>;
		const reply = (result: unknown): void => {
			socket.write(`${JSON.stringify({ id: request.id, result })}\n`);
		};
		if (method === "agent.wait") {
			if (queuedWait !== undefined) {
				reply(queuedWait);
				queuedWait = undefined;
			} else {
				pendingWait = { resolve: reply };
			}
			return;
		}
		if (method === "agent.prompt") {
			prompts.push(String(params.text));
		}
		if (method === "pane.close") {
			closedPanes.push(String(params.pane_id));
		}
		if (method === "agent.get") {
			polls += 1;
			// 第一拍未就绪：CLI 必须走一次 state.delay 再继续。
			reply({
				type: "agent_info",
				agent: { agent_status: "working", interactive_ready: polls > 1 },
			});
			return;
		}
		if (method === "tab.create" || method === "pane.split") {
			panes += 1;
			reply({
				type: method === "tab.create" ? "tab_created" : "pane_info",
				root_pane: { pane_id: `w1:p${panes}` },
				pane: { pane_id: `w1:p${panes}` },
			});
			return;
		}
		if (method === "pane.list") {
			reply({ type: "pane_list", panes: [] });
			return;
		}
		reply({});
	}

	const server: Server = createServer((socket) => {
		sockets.add(socket);
		socket.setEncoding("utf8");
		let buffer = "";
		socket.on("data", (chunk: string) => {
			buffer += chunk;
			let index = buffer.indexOf("\n");
			while (index >= 0) {
				const line = buffer.slice(0, index);
				buffer = buffer.slice(index + 1);
				index = buffer.indexOf("\n");
				if (line.trim() === "") {
					continue;
				}
				try {
					handle(socket, JSON.parse(line) as Record<string, unknown>);
				} catch {
					// 坏帧直接丢。
				}
			}
		});
		socket.on("close", () => sockets.delete(socket));
		socket.on("error", () => sockets.delete(socket));
	});
	await new Promise<void>((resolve) => server.listen(endpoint, resolve));

	return {
		endpoint,
		prompts,
		closedPanes,
		respondWait(status) {
			const frame = agentInfo(status);
			if (pendingWait !== undefined) {
				const reply = pendingWait.resolve;
				pendingWait = undefined;
				reply(frame);
				return;
			}
			queuedWait = frame;
		},
		async close() {
			if (closed) {
				return;
			}
			closed = true;
			for (const socket of sockets) {
				socket.destroy();
			}
			await new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}
