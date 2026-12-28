import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeAtomic } from "./atomic.ts";

/**
 * waiting：还没开始。active：正在跑。held：停下了但没完成（失败、提问、随会话关闭），
 * 用 steer 可以接着跑。done / cancelled 是终态。
 */
export type TurnState = "waiting" | "active" | "held" | "done" | "cancelled";

/** 指向某个子代理的某一回合。只能指向已经存在的回合，所以图里不会有环。 */
export interface Edge {
	id: string;
	turn: number;
}

/** 一个回合交给下游的东西。 */
export interface Handoff {
	text?: string;
	truncated?: boolean;
	output?: string;
	worktree?: string;
}

export interface Turn {
	state: TurnState;
	/** 全局递增的入队序号，决定谁先拿到名额。 */
	order: number;
	text: string;
	after: Edge[];
	startedAt?: number;
	/** 启动失败，text 还没送到子代理手里。续跑时要连同新消息一起送。 */
	unsent?: boolean;
	result?: Handoff;
}

/** 首回合启动子进程要用的参数，原样留到真正启动时。 */
export interface NodeSpec {
	context?: string;
	cwd?: string;
	/** 用这个子代理的工作目录，启动时才解析。 */
	home?: string;
	worktree?: boolean;
	tools?: string[];
	skills?: string[];
	model?: string;
	thinking?: string;
}

export interface FleetNode {
	id: string;
	/** 启动后才有。 */
	runKey?: string;
	/** 分给它自己派子代理的名额。 */
	slots: number;
	spec: NodeSpec;
	turns: Turn[];
	stopped?: boolean;
}

/** 一个父会话一份账本，只有父会话写。 */
export interface FleetMeta {
	version: 1;
	/** 父会话已把子 pane 全部关掉。没有它却还有活跃回合，说明父进程是异常退出或重载。 */
	closed?: boolean;
	nodes: FleetNode[];
}

/** 能派子代理的子代理把账本放在自己的 run 目录，父侧据此回收孙代的 pane。 */
export function fleetPath(dir: string): string {
	return join(dir, "fleet.json");
}

export async function readFleet(file: string): Promise<FleetMeta | undefined> {
	try {
		const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
		const meta = parsed as FleetMeta | null;
		return meta?.version === 1 && Array.isArray(meta.nodes) ? meta : undefined;
	} catch {
		// 没有或损坏都当作没有账本：子代理的结果仍在各自的 run 目录里。
		return undefined;
	}
}

/**
 * 写者令牌单独存一个文件，只有接管的进程写它。
 * 和账本放在一起的话，旧进程在途的一次写入就会把新主人的令牌盖掉。
 */
const ownerPath = (file: string): string => `${file}.owner`;

export async function readFleetOwner(
	file: string,
): Promise<string | undefined> {
	return await readFile(ownerPath(file), "utf8").catch(() => undefined);
}

export async function writeFleetOwner(
	file: string,
	owner: string,
): Promise<void> {
	await mkdir(dirname(file), { recursive: true });
	await writeAtomic(ownerPath(file), owner);
}

export async function writeFleet(file: string, meta: FleetMeta): Promise<void> {
	await mkdir(dirname(file), { recursive: true });
	await writeAtomic(file, JSON.stringify(meta));
}
