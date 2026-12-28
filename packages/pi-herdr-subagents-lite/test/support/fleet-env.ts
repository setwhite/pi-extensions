import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPiChild } from "../../src/extension/pi-child.ts";
import { type Fleet, openFleet } from "../../src/fleet/index.ts";
import {
	type AgentStatus,
	type HerdrClient,
	HerdrError,
} from "../../src/herdr/index.ts";
import {
	type Envelope,
	listRunMetas,
	writeChildResult,
} from "../../src/protocol/index.ts";
import type { ChildLaunchInput } from "../../src/run/index.ts";
import { waitFor } from "./pump.ts";

interface Pane {
	id: string;
	name?: string;
	status: AgentStatus;
	prompts: string[];
	runDir: string;
	open: boolean;
	cwd: string;
	waiters: Set<() => void>;
}

/** 一台假 herdr：每个 pane 各自记状态，多个子代理可以同时在跑。跨父进程共用。 */
export function fakeHerdr() {
	const panes: Pane[] = [];
	const failures: Error[] = [];
	const get = (id: string): Pane => {
		const pane = panes.find((item) => item.id === id && item.open);
		if (!pane) throw new HerdrError("pane_not_found", `no pane ${id}`);
		return pane;
	};
	const set = (pane: Pane, status: AgentStatus): void => {
		pane.status = status;
		for (const wake of [...pane.waiters]) wake();
	};
	const open = (cwd: string, env: Record<string, string>): string => {
		const id = `w1:p${panes.length + 1}`;
		panes.push({
			id,
			cwd,
			status: "idle",
			prompts: [],
			runDir: env.PI_SUBAGENT_RUN_DIR ?? "",
			open: true,
			waiters: new Set(),
		});
		return id;
	};
	const client: HerdrClient = {
		async createTab({ cwd, env }) {
			const failure = failures.shift();
			if (failure) throw failure;
			return open(cwd, env);
		},
		async createWorktree({ label }) {
			return {
				workspaceId: `w-${label}`,
				tabId: "t",
				paneId: open("/", {}),
				path: `/trees/${label}`,
			};
		},
		splitPane: async ({ cwd, env }) => open(cwd, env),
		removeWorktree: async () => undefined,
		async startAgent({ paneId, name }) {
			if (panes.some((pane) => pane.open && pane.name === name))
				throw new HerdrError("agent_name_taken", name);
			get(paneId).name = name;
		},
		getAgent: async (id) => ({
			status: get(id).status,
			interactiveReady: true,
		}),
		async prompt(id, text) {
			const pane = get(id);
			pane.prompts.push(text);
			set(pane, "working");
		},
		sendKeys: async (id) => set(get(id), "idle"),
		waitAgent: (id, until, _timeout, signal) =>
			new Promise((resolve, reject) => {
				const pane = panes.find((item) => item.id === id);
				const check = (): void => {
					if (!pane?.open) reject(new HerdrError("pane_not_found", id));
					else if (until.includes(pane.status)) resolve(pane.status);
					else return;
					pane?.waiters.delete(check);
				};
				pane?.waiters.add(check);
				signal?.addEventListener("abort", () => pane?.waiters.delete(check));
				check();
			}),
		async closePane(id) {
			const pane = panes.find((item) => item.id === id);
			if (!pane) return;
			pane.open = false;
			for (const wake of [...pane.waiters]) wake();
		},
		listPanes: async () => [],
		close: () => undefined,
	};
	/** 按 id 找它最近的 pane。 */
	const paneOf = (id: string): Pane | undefined =>
		panes.findLast(({ runDir }) => runDir.endsWith(`-${id}`));
	return {
		client,
		panes,
		paneOf,
		failTab: (error: Error) => failures.push(error),
		openIds: () =>
			panes
				.filter((pane) => pane.open && pane.name)
				.map((pane) => pane.name?.replace(/-[a-z0-9]{4}$/, "")),
		/** 子代理结束一个回合。 */
		async finish(
			id: string,
			text: string,
			state: Parameters<typeof writeChildResult>[1]["state"] = "turn_end",
		) {
			await waitFor(() => paneOf(id)?.status === "working");
			const pane = paneOf(id) as Pane;
			await writeChildResult(pane.runDir, {
				state,
				text,
				...(state === "error"
					? { errorKind: "rate_limited" as const, errorMessage: text }
					: {}),
				...(state === "needs_input" ? { questions: [{ question: text }] } : {}),
			});
			set(pane, "idle");
		},
		/** 进程没了，没有任何收尾。 */
		crash(id: string) {
			const pane = paneOf(id) as Pane;
			pane.open = false;
			for (const wake of [...pane.waiters]) wake();
		},
	};
}

const roots: string[] = [];
const fleets: Fleet[] = [];

export async function cleanupFleets(): Promise<void> {
	await Promise.all(fleets.splice(0).map((fleet) => fleet.shutdown()));
	await Promise.all(
		roots
			.splice(0)
			.map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })),
	);
}

export interface FleetEnvOptions {
	maxConcurrent?: number;
	/** 共用同一台 herdr 与磁盘：下一个父进程，或同一棵树里的子代理。 */
	from?: { root: string; herdr: ReturnType<typeof fakeHerdr> };
	file?: string;
}

export async function setupFleet(options: FleetEnvOptions = {}) {
	const root =
		options.from?.root ?? mkdtempSync(join(tmpdir(), "pi-herdr-fleet-"));
	if (!options.from) roots.push(root);
	const herdr = options.from?.herdr ?? fakeHerdr();
	const envelopes: Envelope[] = [];
	const problems: string[] = [];
	const launches: ChildLaunchInput[] = [];
	const child = createPiChild();
	const runsDir = join(root, "runs");
	const fleet = await openFleet({
		client: herdr.client,
		file: options.file ?? join(root, "fleet.json"),
		cwd: root,
		child: {
			command(input) {
				launches.push(input);
				return child.command(input);
			},
		},
		runsDir,
		sessionsDir: join(root, "sessions"),
		maxConcurrent: options.maxConcurrent ?? 16,
		excludeTools: [],
		summaryMaxChars: 200,
		interruptGraceMs: 1_000,
		stallWarnMs: 0,
		onProblem: (message) => problems.push(message),
		async deliver(envelope) {
			envelopes.push(envelope);
		},
	});
	fleets.push(fleet);
	return {
		root,
		herdr,
		fleet,
		envelopes,
		problems,
		launches,
		runs: () => listRunMetas(runsDir),
		statuses: () =>
			Object.fromEntries(fleet.rows().map(({ id, status }) => [id, status])),
		/** 等到父代理收到 count 条结算。 */
		heard: (count: number) => waitFor(() => envelopes.length >= count),
		started: (id: string) =>
			waitFor(() => (herdr.paneOf(id)?.prompts.length ?? 0) > 0),
	};
}
