import {
	type AgentStatus,
	type CreateTabInput,
	type HerdrClient,
	HerdrError,
	type PaneState,
	type StartAgentInput,
} from "../../src/herdr/index.ts";

type Waiter = {
	resolve(status: AgentStatus): void;
	reject(error: Error): void;
	timer?: ReturnType<typeof setTimeout>;
};

export type HoldMethod =
	| "createTab"
	| "splitPane"
	| "startAgent"
	| "prompt"
	| "getAgent"
	| "closePane";

export interface FakeClient {
	client: HerdrClient;
	calls: string[];
	prompts: string[];
	closedPanes: string[];
	removedWorktrees: string[];
	tabs: CreateTabInput[];
	agents: StartAgentInput[];
	waitTargets: string[];
	waitTimeouts: Array<number | undefined>;
	readyPolls: string[];
	queueReadiness(...values: boolean[]): void;
	/** 模拟子代理当前在 herdr 里的状态；默认 idle。 */
	setAgentStatus(status: AgentStatus): void;
	pendingWaits(): number;
	resolveWait(status: AgentStatus): void;
	rejectWait(error: Error): void;
	failNext(
		method:
			| "startAgent"
			| "prompt"
			| "createTab"
			| "splitPane"
			| "removeWorktree",
		error: Error,
	): void;
	/** 把下一次调用卡在门口，返回放行函数：用来把 async 动作停在指定 await 上验证竞态。 */
	holdNext(method: HoldMethod): () => void;
}

export function fakeClient(): FakeClient {
	const calls: string[] = [];
	const prompts: string[] = [];
	const closedPanes: string[] = [];
	const removedWorktrees: string[] = [];
	const tabs: CreateTabInput[] = [];
	const agents: StartAgentInput[] = [];
	const waitTargets: string[] = [];
	const waitTimeouts: Array<number | undefined> = [];
	const readyPolls: string[] = [];
	const readiness: boolean[] = [];
	const waiters: Waiter[] = [];
	let agentStatus: AgentStatus = "idle";
	const failures = new Map<string, Error>();
	const gates = new Map<string, Array<Promise<void>>>();
	let panes = 0;

	function guard(method: string): void {
		const failure = failures.get(method);
		if (failure !== undefined) {
			failures.delete(method);
			throw failure;
		}
	}

	async function waitGate(method: string): Promise<void> {
		await gates.get(method)?.shift();
	}

	const client: HerdrClient = {
		async createTab(input) {
			calls.push("createTab");
			guard("createTab");
			await waitGate("createTab");
			tabs.push(input);
			panes += 1;
			return `w1:p${panes}`;
		},
		async createWorktree() {
			calls.push("createWorktree");
			panes += 1;
			return {
				workspaceId: "w9",
				tabId: "w9:t1",
				paneId: `w9:p${panes}`,
				path: "/tmp/wt",
			};
		},
		async splitPane() {
			calls.push("splitPane");
			guard("splitPane");
			await waitGate("splitPane");
			panes += 1;
			return `w9:p${panes}`;
		},
		async removeWorktree(workspaceId) {
			calls.push("removeWorktree");
			guard("removeWorktree");
			removedWorktrees.push(workspaceId);
		},
		async startAgent(input) {
			calls.push("startAgent");
			guard("startAgent");
			await waitGate("startAgent");
			agents.push(input);
		},
		async getAgent(target) {
			calls.push("getAgent");
			await waitGate("getAgent");
			readyPolls.push(target);
			return {
				status: agentStatus,
				interactiveReady: readiness.shift() ?? true,
			};
		},
		async prompt(target, text) {
			calls.push("prompt");
			guard("prompt");
			await waitGate("prompt");
			prompts.push(`${target}|${text}`);
		},
		async sendKeys() {
			calls.push("sendKeys");
		},
		async waitAgent(target, _until, timeoutMs) {
			calls.push("waitAgent");
			waitTargets.push(target);
			waitTimeouts.push(timeoutMs);
			return await new Promise<AgentStatus>((resolve, reject) => {
				const waiter: Waiter = { resolve, reject };
				if (timeoutMs !== undefined) {
					waiter.timer = setTimeout(() => {
						const index = waiters.indexOf(waiter);
						if (index >= 0) {
							waiters.splice(index, 1);
						}
						reject(
							new HerdrError("timeout", "timed out waiting for agent status"),
						);
					}, timeoutMs);
					waiter.timer.unref?.();
				}
				waiters.push(waiter);
			});
		},
		async closePane(paneId) {
			calls.push("closePane");
			await waitGate("closePane");
			closedPanes.push(paneId);
		},
		async listPanes(): Promise<PaneState[]> {
			return [];
		},
		close() {
			calls.push("close");
		},
	};

	return {
		client,
		calls,
		prompts,
		closedPanes,
		removedWorktrees,
		tabs,
		agents,
		waitTargets,
		waitTimeouts,
		readyPolls,
		queueReadiness(...values) {
			readiness.push(...values);
		},
		setAgentStatus(status) {
			agentStatus = status;
		},
		pendingWaits: () => waiters.length,
		// 一次状态变化会满足所有在途 wait；watcher 唤醒后重开的那条也一起收尾，和真实 herdr 一致。
		resolveWait(status) {
			const pending = waiters.splice(0);
			if (pending.length === 0) {
				throw new Error("no pending wait");
			}
			for (const waiter of pending) {
				if (waiter.timer !== undefined) clearTimeout(waiter.timer);
				waiter.resolve(status);
			}
		},
		rejectWait(error) {
			const pending = waiters.splice(0);
			if (pending.length === 0) {
				throw new Error("no pending wait");
			}
			for (const waiter of pending) {
				if (waiter.timer !== undefined) clearTimeout(waiter.timer);
				waiter.reject(error);
			}
		},
		failNext(method, error) {
			failures.set(method, error);
		},
		holdNext(method) {
			let release: () => void = () => undefined;
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			const queue = gates.get(method) ?? [];
			queue.push(gate);
			gates.set(method, queue);
			return release;
		},
	};
}
