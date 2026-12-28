// 每个 e2e 文件自建一套隔离环境：临时目录、隔离 agent 目录、named herdr session、真实 run 服务。
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll } from "vitest";
import { createPiChild } from "../../src/extension/pi-child.ts";
import { type Fleet, openFleet } from "../../src/fleet/index.ts";
import {
	type AgentStatus,
	createHerdrClient,
	type HerdrClient,
	socketEndpoint,
} from "../../src/herdr/index.ts";
import { createTransport, type Transport } from "../../src/herdr/socket.ts";
import {
	createRunService,
	type Envelope,
	type RunService,
} from "../../src/run/index.ts";
import { startAgentWhenReady } from "../../src/run/start.ts";
import { prepareDirs } from "./env.ts";
import {
	spawnSessionServer,
	stopSessionServer,
	waitForSessionServer,
} from "./herdr-server.ts";
import { HERDR_BIN, prereqs } from "./prereq.ts";
import { cleanEnv, sleep, waitFor } from "./process.ts";

export interface E2e {
	root: string;
	agentDir: string;
	project: string;
	runsDir: string;
	sessionsDir: string;
	socket: string;
	client: HerdrClient;
	service: RunService;
	/** run 服务实际发出的 client 调用，按顺序记录。 */
	calls: string[];
	batches: Envelope[][];
	problems: string[];
	/** 同一台 herdr 上的 fleet；同名账本再开一次就是下一个父进程。 */
	openFleet(name: string, delivered: Envelope[]): Promise<Fleet>;
	/** 像用户一样在 herdr 里开一个 pi，返回它的会话文件。 */
	openPi(name: string, prompt: string): Promise<string>;
	/** 原生 RPC：单测覆盖不到的命令（如 pane.process_info）在这里直接调。 */
	call(method: string, params?: Record<string, unknown>): Promise<unknown>;
	paneStatus(paneId: string): Promise<AgentStatus | undefined>;
	envelopes(): Envelope[];
	teardown(): Promise<void>;
}

export async function startE2e(): Promise<E2e> {
	const prereq = prereqs();
	if (!prereq.ok || !HERDR_BIN) throw new Error(prereq.reason);
	const root = mkdtempSync(join(tmpdir(), "pi-herdr-e2e-"));
	let spawned: ChildProcess | undefined;
	let transport: Transport | undefined;
	let client: HerdrClient | undefined;
	const server = {
		bin: HERDR_BIN,
		sessionName: `e2e-${process.pid}-${Date.now().toString(36)}`,
		env: cleanEnv({
			PI_CODING_AGENT_DIR: join(root, "agent"),
			PI_OFFLINE: "1",
		}),
		cwd: root,
	};
	const cleanup = async () => {
		client?.close();
		transport?.close();
		try {
			if (spawned) await stopSessionServer(server);
		} finally {
			spawned?.kill();
			rmSync(root, {
				recursive: true,
				force: true,
				maxRetries: 20,
				retryDelay: 300,
			});
		}
	};
	try {
		const { agentDir, project, runsDir, sessionsDir } = prepareDirs(root);
		spawned = spawnSessionServer(server);
		const socket = await waitForSessionServer(server);
		const endpoint = socketEndpoint(socket);
		transport = createTransport(endpoint);
		client = createHerdrClient(endpoint);
		await transport.request("workspace.create", {
			cwd: project,
			label: "e2e",
			focus: true,
		});
		const batches: Envelope[][] = [];
		const problems: string[] = [];
		const calls: string[] = [];
		// 记录 run 服务的调用顺序：真机上要验证它先轮询 agent.get 再 prompt。
		const recorded = Object.fromEntries(
			Object.entries(client).map(([name, method]) => [
				name,
				(...args: unknown[]) => {
					calls.push(name);
					return (method as (...inner: unknown[]) => unknown)(...args);
				},
			]),
		) as unknown as HerdrClient;
		const service = createRunService({
			client: recorded,
			child: createPiChild(),
			runsDir,
			sessionsDir,
			excludeTools: ["ask"],
			summaryMaxChars: 2000,
			interruptGraceMs: 5000,
			stallWarnMs: 0,
			onProblem: (message) => problems.push(message),
			onSettled: (envelope) => batches.push([envelope]),
		});
		const active = { client, service };
		const base = {
			client,
			cwd: project,
			child: createPiChild(),
			runsDir,
			sessionsDir,
			excludeTools: ["ask"],
			summaryMaxChars: 2000,
			interruptGraceMs: 5000,
			stallWarnMs: 0,
			onProblem: (message: string) => {
				problems.push(message);
			},
		};
		return {
			root,
			agentDir,
			project,
			runsDir,
			sessionsDir,
			socket,
			client: active.client,
			service: active.service,
			calls,
			batches,
			problems,
			openFleet: (name, delivered) =>
				openFleet({
					...base,
					file: join(root, name, "fleet.json"),
					maxConcurrent: 4,
					async deliver(envelope) {
						delivered.push(envelope);
					},
				}),
			async openPi(name, prompt) {
				const file = join(agentDir, "sessions", `${name}.jsonl`);
				const paneId = await active.client.createTab({
					cwd: project,
					label: name,
					env: {},
				});
				const seam = { client: active.client, now: Date.now, delay: sleep };
				await startAgentWhenReady(seam, {
					name,
					paneId,
					kind: "pi",
					args: ["--session", file],
				});
				await waitFor(
					async () => (await active.client.getAgent(paneId)).interactiveReady,
					"pi to accept input",
				);
				await active.client.prompt(paneId, prompt);
				return file;
			},
			call: (method, params) =>
				(transport as Transport).request(method, params, { timeoutMs: 20_000 }),
			async paneStatus(paneId) {
				const panes = await active.client.listPanes();
				return panes.find((pane) => pane.paneId === paneId)?.agentStatus;
			},
			envelopes() {
				return batches.flat();
			},
			async teardown() {
				try {
					const { failed } = await active.service.closeChildren();
					if (failed.length)
						throw new Error(`Failed to close panes: ${JSON.stringify(failed)}`);
				} finally {
					await cleanup();
				}
			},
		};
	} catch (error) {
		await cleanup();
		throw error;
	}
}

export function useE2e(): () => E2e {
	let current: E2e | undefined;
	beforeAll(async () => {
		current = await startE2e();
	}, 240_000);
	afterAll(async () => {
		await current?.teardown();
	}, 120_000);
	return () => {
		if (current === undefined) {
			throw new Error("e2e harness is not ready");
		}
		return current;
	};
}
