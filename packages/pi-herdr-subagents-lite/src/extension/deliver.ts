import type { Envelope } from "../run/index.ts";
import type { OutboxPolicy, OutboxStore } from "./outbox.ts";
import type { ExtensionRegistrar } from "./types.ts";

export function renderEnvelope(envelope: Envelope): string {
	const lines = [`[subagent ${envelope.id}] ${envelope.status}`];
	if (envelope.summary !== undefined) {
		lines.push(envelope.summary);
	}
	for (const question of envelope.questions ?? []) {
		const options =
			question.options === undefined
				? ""
				: ` [${question.options.join(" | ")}]`;
		const context =
			question.context === undefined ? "" : ` (${question.context})`;
		lines.push(`? ${question.question}${context}${options}`);
	}
	const paths: string[] = [];
	if (envelope.paths.worktree !== undefined) {
		paths.push(`worktree: ${envelope.paths.worktree}`);
	}
	if (envelope.paths.output !== undefined) {
		paths.push(`full text: ${envelope.paths.output}`);
	}
	if (paths.length > 0) {
		lines.push(paths.join("\n"));
	}
	if (envelope.truncated === true) {
		lines.push("(summary truncated; the full text is in the file above)");
	}
	return lines.join("\n");
}

export interface DeliveryDeps {
	pi: ExtensionRegistrar;
	outbox: OutboxStore;
	policy(): OutboxPolicy;
	/** 宿主会话身份：只投自己会话的条目，别的会话的留在盘上等它自己的 flush。 */
	sessionId(): string;
	/** agent_start 到 agent_settled 之间为真：这期间结算只落盘，不交给宿主。 */
	isBusy(): boolean;
}

export interface Delivery {
	/** 结算入口：先落盘，再在空闲时投递。 */
	stage(envelopes: Envelope[]): Promise<void>;
	flush(): Promise<void>;
}

/**
 * 结算只有一个去处：空闲时整批交给宿主，忙时留在 outbox 等 agent_settled。
 * 落盘、提交、清盘整段串行，所以同一条结算不会被投第二次，也不会被并发清盘吞掉（DEC-0077）。
 */
export function createDelivery(deps: DeliveryDeps): Delivery {
	const delivered = new Set<string>();
	let chain: Promise<unknown> = Promise.resolve();

	/** 读改写的每一步都要排队：别的结算不能插在「读盘」与「清盘」之间。 */
	function serialize<T>(task: () => Promise<T>): Promise<T> {
		const next = chain.then(task, task);
		chain = next.catch(() => undefined);
		return next;
	}

	async function deliverOnce(): Promise<void> {
		if (deps.isBusy()) {
			return;
		}
		const sessionId = deps.sessionId();
		const entries = await deps.outbox.read(deps.policy());
		// 读盘是异步的：这期间宿主可能已经开始新回合，那就留在 outbox 等下一次 settle。
		if (deps.isBusy()) {
			return;
		}
		// 别的会话的条目原样留在盘上：投进本会话就是别人的通知，清掉就是让它们永远收不到。
		const mine = entries.filter((entry) => entry.sessionId === sessionId);
		if (mine.length === 0) {
			return;
		}
		const fresh = mine.filter((entry) => !delivered.has(entry.key));
		if (fresh.length > 0) {
			deps.pi.sendMessage(
				{
					customType: "subagent_result",
					content: fresh
						.map((entry) => renderEnvelope(entry.envelope))
						.join("\n\n"),
					display: true,
				},
				{ triggerTurn: true, deliverAs: "followUp" },
			);
			for (const entry of fresh) {
				delivered.add(entry.key);
			}
		}
		await deps.outbox.clear(sessionId);
	}

	return {
		stage(envelopes) {
			if (envelopes.length === 0) {
				return Promise.resolve();
			}
			return serialize(async () => {
				await deps.outbox.add(deps.sessionId(), envelopes, deps.policy());
				await deliverOnce();
			});
		},
		flush() {
			return serialize(deliverOnce);
		},
	};
}
