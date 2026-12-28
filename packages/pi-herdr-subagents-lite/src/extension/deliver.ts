import type {
	Envelope,
	OutboxEntry,
	OutboxPolicy,
	OutboxStore,
} from "../protocol/index.ts";
import { buildResultMessage } from "./result-message.ts";
import type {
	AgentMessage,
	ExtensionRegistrar,
	TurnEndResult,
} from "./types.ts";

export interface DeliveryDeps {
	pi: ExtensionRegistrar;
	outbox: OutboxStore;
	policy(): OutboxPolicy;
	/** 宿主会话身份：只投自己会话的条目，别的会话的留在盘上等它自己的 flush。 */
	sessionId(): string;
	/** 主代理忙或合并窗口未关闭：只落盘。 */
	isBusy(): boolean;
	isCurrent?(envelope: Envelope): boolean;
	onAckError(error: unknown): void;
}

export interface Delivery {
	/** 结算入口：先落盘，再在空闲时投递。 */
	stage(envelopes: Envelope[]): Promise<void>;
	flush(): Promise<void>;
	waitForWrites(): Promise<void>;
	/** 还有结算在路上：已经发生，但还没交给宿主。 */
	owed(): boolean;
	/** turn_end 忙时取走本会话的待投递结算；空则 undefined。与 flush 共用串行链。 */
	drain(): Promise<AgentMessage | undefined>;
}

/**
 * 结算只有一个去处：空闲时整批交给宿主，忙时留在 outbox。
 * 忙时的消费口是 turn_end 的 drain；它和 flush 共用同一条串行链，同一批只会被取走一次。
 */
export function createDelivery(deps: DeliveryDeps): Delivery {
	const delivered = new Set<string>();
	let owed = 0;
	let chain: Promise<unknown> = Promise.resolve();

	/** 同一个宿主的写入、投递与确认串行，避免 flush 与 drain 重复交付。 */
	function serialize<T>(task: () => Promise<T>): Promise<T> {
		const next = chain.then(task, task);
		chain = next.catch(() => undefined);
		return next;
	}

	async function pending(snapshot?: OutboxEntry[]): Promise<OutboxEntry[]> {
		const sessionId = deps.sessionId();
		const entries = snapshot ?? (await deps.outbox.read(deps.policy()));
		// 别的会话的条目原样留在盘上：投进本会话就是别人的通知，清掉就是让它们永远收不到。
		return entries.filter((entry) => entry.sessionId === sessionId);
	}

	function acknowledge(entries: OutboxEntry[]): Promise<void> {
		return deps.outbox.acknowledge(entries.map((entry) => entry.key));
	}

	async function deliverOnce(snapshot?: OutboxEntry[]): Promise<void> {
		if (deps.isBusy()) {
			return;
		}
		const mine = await pending(snapshot);
		// 读盘是异步的：这期间宿主可能已经开始新回合，那就留在 outbox 等下一次 settle。
		if (deps.isBusy() || mine.length === 0) {
			return;
		}
		const fresh = mine.filter((entry) => !delivered.has(entry.key));
		if (fresh.length > 0) {
			deps.pi.sendMessage(buildResultMessage(fresh, deps.isCurrent), {
				triggerTurn: true,
				deliverAs: "followUp",
			});
			for (const entry of fresh) {
				delivered.add(entry.key);
			}
		}
		owed = Math.max(0, owed - fresh.length);
		await acknowledge(mine);
	}

	async function drainOnce(): Promise<AgentMessage | undefined> {
		const mine = await pending();
		const fresh = mine.filter((entry) => !delivered.has(entry.key));
		if (fresh.length === 0) {
			if (mine.length > 0) {
				await acknowledge(mine);
			}
			return undefined;
		}
		const message = buildResultMessage(fresh, deps.isCurrent);
		owed = Math.max(0, owed - fresh.length);
		// 部分文件可能已清除，不能再丢掉整批消息。剩下的条目下次只确认，不重发。
		await acknowledge(mine).catch(deps.onAckError);
		for (const entry of fresh) {
			delivered.add(entry.key);
		}
		return message;
	}

	return {
		stage(envelopes) {
			if (envelopes.length === 0) {
				return Promise.resolve();
			}
			const sessionId = deps.sessionId();
			const deferred = deps.isBusy();
			owed += envelopes.length;
			return serialize(async () => {
				const snapshot = await deps.outbox.add(
					sessionId,
					envelopes,
					deps.policy(),
				);
				if (!deferred) await deliverOnce(snapshot);
			});
		},
		flush() {
			return serialize(() => deliverOnce());
		},
		async waitForWrites() {
			await chain;
		},
		owed: () => owed > 0,
		drain() {
			return serialize(drainOnce);
		},
	};
}

/** 忙时不进宿主队列，直接把待投递结算插进当前工具循环。 */
export async function turnEndResult(
	delivery: Delivery,
	outcome: "completed" | "aborted" | "error",
	entries: readonly unknown[] = [],
): Promise<TurnEndResult | undefined> {
	if (outcome === "aborted") return undefined;
	const message = await delivery.drain();
	if (message === undefined) return undefined;
	return {
		entries: [...entries, { type: "custom_message", ...message }],
		continue: true,
	};
}
