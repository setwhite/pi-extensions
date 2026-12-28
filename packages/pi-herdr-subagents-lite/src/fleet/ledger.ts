import { randomUUID } from "node:crypto";
import {
	errorText,
	type FleetMeta,
	type FleetNode,
	readFleet,
	readFleetOwner,
	writeFleet,
	writeFleetOwner,
	writeRunMeta,
} from "../protocol/index.ts";
import { metaOf, type RunRecord } from "../run/index.ts";

export interface Ledger {
	/** 换上自己的令牌，读出旧账本。 */
	claim(): Promise<FleetMeta | undefined>;
	/** 排队落盘，写的是真正动笔那一刻的状态。 */
	save(): void;
	saveRun(record: RunRecord): Promise<void>;
	/** 同一会话在别的进程里打开了：对方成为写者，这边只能停手。 */
	superseded(): Promise<boolean>;
	/** 标记子 pane 已随会话关闭，之后不再写。 */
	seal(): Promise<void>;
	settled(): Promise<void>;
}

export function createLedger(
	file: string,
	nodes: ReadonlyMap<string, FleetNode>,
	onProblem: (message: string) => void,
): Ledger {
	const owner = randomUUID();
	let chain: Promise<void> = Promise.resolve();
	let queued = false;
	let lost = false;
	let sealed = false;

	async function superseded(): Promise<boolean> {
		if (lost) return true;
		const current = await readFleetOwner(file);
		if (current === undefined || current === owner) return false;
		lost = true;
		onProblem(
			"this session is open in another pi process, which now manages its subagents",
		);
		return true;
	}

	async function write(closed: boolean): Promise<void> {
		if (await superseded()) return;
		await writeFleet(file, {
			version: 1,
			...(closed ? { closed } : {}),
			nodes: [...nodes.values()],
		});
	}

	function enqueue(task: () => Promise<void>): Promise<void> {
		chain = chain.then(task).catch((error: unknown) => {
			// 账本只用于恢复。写不进去不能影响正在跑的子代理。
			onProblem(`subagent ledger not saved: ${errorText(error)}`);
		});
		return chain;
	}

	return {
		async claim() {
			// 先换令牌再读：旧进程看到令牌变了就不再写，读到的是它最后一版。
			await writeFleetOwner(file, owner);
			return await readFleet(file);
		},
		save() {
			if (queued || sealed) return;
			queued = true;
			void enqueue(async () => {
				queued = false;
				if (!sealed) await write(false);
			});
		},
		async saveRun(record) {
			if (sealed) return;
			await writeRunMeta(record.runDir, metaOf(record, Date.now())).catch(
				(error: unknown) =>
					onProblem(`${record.id}: run.json not saved: ${errorText(error)}`),
			);
		},
		superseded,
		seal() {
			sealed = true;
			return enqueue(() => write(true));
		},
		settled: () => chain,
	};
}
