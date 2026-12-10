import {
	type AgentStatus,
	type HerdrClient,
	HerdrError,
	type PaneState,
	type StartAgentInput,
} from "pi-herdr-subagents-lite/herdr";

type Waiter = {
	resolve(status: AgentStatus): void;
	reject(error: Error): void;
	timer?: ReturnType<typeof setTimeout>;
};

export interface FakeClient {
	client: HerdrClient;
	calls: string[];
	prompts: string[];
	closedPanes: string[];
	removedWorktrees: string[];
	agents: StartAgentInput[];
	setAgentStatus(status: AgentStatus): void;
	/** 下一次 createTab 直接失败：模拟打断后重开 pane 失败。 */
	failPaneCreate(): void;
	pendingWaits(): number;
	whenWaiting(): Promise<void>;
	resolveWait(status: AgentStatus): void;
	rejectWait(error: Error): void;
}

/** 只实现 CLI 用到的 seam：创建、启动、提示、等待与关闭。 */
export function fakeClient(): FakeClient {
	const calls: string[] = [];
	const prompts: string[] = [];
	const closedPanes: string[] = [];
	const removedWorktrees: string[] = [];
	const agents: StartAgentInput[] = [];
	const waiters: Waiter[] = [];
	const waitObservers: Array<() => void> = [];
	let agentStatus: AgentStatus = "idle";
	let panes = 0;
	let paneCreateFails = false;

	const client: HerdrClient = {
		async createTab() {
			calls.push("createTab");
			if (paneCreateFails) {
				paneCreateFails = false;
				throw new HerdrError("create_tab_failed", "tab create failed");
			}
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
			panes += 1;
			return `w9:p${panes}`;
		},
		async removeWorktree(workspaceId) {
			calls.push("removeWorktree");
			removedWorktrees.push(workspaceId);
		},
		async startAgent(input) {
			calls.push("startAgent");
			agents.push(input);
		},
		async getAgent() {
			calls.push("getAgent");
			return { status: agentStatus, interactiveReady: true };
		},
		async prompt(target, text) {
			calls.push("prompt");
			prompts.push(`${target}|${text}`);
		},
		async sendKeys() {
			calls.push("sendKeys");
		},
		async waitAgent(_target, _until, timeoutMs) {
			calls.push("waitAgent");
			return await new Promise<AgentStatus>((resolve, reject) => {
				const waiter: Waiter = { resolve, reject };
				if (timeoutMs !== undefined) {
					waiter.timer = setTimeout(() => {
						const index = waiters.indexOf(waiter);
						if (index >= 0) waiters.splice(index, 1);
						reject(new HerdrError("timeout", "timed out"));
					}, timeoutMs);
					waiter.timer.unref?.();
				}
				waiters.push(waiter);
				for (const notify of waitObservers.splice(0)) notify();
			});
		},
		async closePane(paneId) {
			calls.push("closePane");
			closedPanes.push(paneId);
		},
		async listPanes(): Promise<PaneState[]> {
			return [];
		},
		close() {
			calls.push("close");
		},
	};

	const settleAll = (action: (waiter: Waiter) => void): void => {
		const pending = waiters.splice(0);
		if (pending.length === 0) throw new Error("no pending wait");
		for (const waiter of pending) {
			if (waiter.timer !== undefined) clearTimeout(waiter.timer);
			action(waiter);
		}
	};

	return {
		client,
		calls,
		prompts,
		closedPanes,
		removedWorktrees,
		agents,
		setAgentStatus(status) {
			agentStatus = status;
		},
		failPaneCreate() {
			paneCreateFails = true;
		},
		pendingWaits: () => waiters.length,
		whenWaiting: () =>
			waiters.length > 0
				? Promise.resolve()
				: new Promise<void>((resolve) => waitObservers.push(resolve)),
		resolveWait: (status) => settleAll((waiter) => waiter.resolve(status)),
		rejectWait: (error) => settleAll((waiter) => waiter.reject(error)),
	};
}
