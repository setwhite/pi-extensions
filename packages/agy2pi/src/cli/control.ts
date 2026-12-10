import type { HerdrClient } from "pi-herdr-subagents-lite/herdr";
import type { Envelope } from "pi-herdr-subagents-lite/protocol";
import { readRunMeta, writeRunMeta } from "pi-herdr-subagents-lite/protocol";
import {
	createRunService,
	type RunRecord,
	type RunService,
} from "pi-herdr-subagents-lite/run";
import { createCliChild } from "./child.ts";
import { renderStall } from "./envelope.ts";
import { metaOf } from "./meta-record.ts";
import type { Runtime } from "./runtime.ts";

export interface Control {
	service: RunService;
	/** 等本回合结算：stalled 边走边打印，被别的进程接管时返回 "superseded"。 */
	settle(id: string): Promise<Envelope | "superseded">;
	/** 等 prompt 投出并落盘 running；投递前就结算则返回该信封，被接管返回 "superseded"。 */
	delivered(id: string): Promise<"sent" | "superseded" | Envelope>;
}

/** 只截 prompt：它是消息投出的唯一证据，其余调用原样透传。 */
function spyPrompts(client: HerdrClient, onPrompt: () => void): HerdrClient {
	return new Proxy(client, {
		get(target, property) {
			if (property === "prompt") {
				return async (paneId: string, text: string) => {
					await target.prompt(paneId, text);
					onPrompt();
				};
			}
			const value = Reflect.get(target, property, target);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

export function createControl(
	runtime: Runtime,
	client: HerdrClient,
	records: RunRecord[] = [],
): Control {
	let takeover: () => void = () => undefined;
	const takenOver = new Promise<"superseded">((done) => {
		takeover = () => done("superseded");
	});
	// 结算信封先落 inbox 再交给等待者：命令挂上等待之前就到的信封不会丢。
	const inbox: Envelope[] = [];
	const waiters: Array<{ id: string; done: (envelope: Envelope) => void }> = [];
	const take = (id: string): Promise<Envelope> => {
		const early = takeFromInbox(id);
		if (early !== undefined) {
			return Promise.resolve(early);
		}
		return new Promise<Envelope>((done) => {
			waiters.push({ id, done });
		});
	};
	const takeFromInbox = (id: string): Envelope | undefined => {
		const index = inbox.findIndex((envelope) => envelope.id === id);
		return index < 0 ? undefined : inbox.splice(index, 1)[0];
	};
	const flush = (): void => {
		for (const waiter of waiters.splice(0)) {
			const early = takeFromInbox(waiter.id);
			if (early === undefined) {
				waiters.push(waiter);
			} else {
				waiter.done(early);
			}
		}
	};
	// 投递确认：prompt 真的发出，并且在那之后又落盘了一次 running。
	let promptSeen = false;
	let runningWrites = 0;
	let runningAtPrompt = 0;
	let markSent: () => void = () => undefined;
	const sent = new Promise<"sent">((done) => {
		markSent = () => done("sent");
	});
	const checkDelivered = (): void => {
		if (promptSeen && runningWrites > runningAtPrompt) {
			markSent();
		}
	};
	// prompt 是「消息真的投出」的唯一信号，只在这一层包一次。
	const watched = spyPrompts(client, () => {
		promptSeen = true;
		runningAtPrompt = runningWrites;
		checkDelivered();
	});

	const service = createRunService({
		client: watched,
		child: createCliChild({ guidance: runtime.config.guidance.request_input }),
		runsDir: runtime.runsDir,
		sessionsDir: runtime.sessionsDir,
		maxConcurrent: runtime.config.maxConcurrent,
		excludeTools: runtime.config.excludeTools,
		summaryMaxChars: runtime.config.summaryMaxChars,
		// CLI 不合并窗口：一次结算就是一次进程退出通知。
		aggregateWindowMs: 0,
		interruptGraceMs: runtime.config.interruptGraceMs,
		stallWarnMs: runtime.config.stallWarnMs,
		initialRuns: records,
		...(runtime.workspaceId === undefined
			? {}
			: { workspaceId: runtime.workspaceId }),
		onRecordChange: async (record) => {
			await writeRunMeta(record.runDir, metaOf(record, runtime.now()));
			if (record.status === "running") {
				runningWrites += 1;
				checkDelivered();
			}
		},
		isSuperseded: async (record) => {
			const meta = await readRunMeta(record.runDir);
			if (meta === undefined || meta.generation <= record.generation) {
				return false;
			}
			takeover();
			return true;
		},
		onProblem: (message) => runtime.io.err(`error: ${message}`),
	});
	service.onBatch((batch) => {
		for (const envelope of batch) {
			if (envelope.notice === "stalled") {
				runtime.io.out(renderStall(envelope));
				continue;
			}
			inbox.push(envelope);
			flush();
		}
	});
	runtime.track(client, service);

	return {
		service,
		settle(id) {
			const settled = take(id);
			service.watch?.(id);
			return Promise.race([settled, takenOver]);
		},
		delivered(id) {
			const settled = take(id);
			return Promise.race([sent, takenOver, settled]);
		},
	};
}
