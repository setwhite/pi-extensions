import { mkdtempSync } from "node:fs";
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDelivery } from "../../src/extension/deliver.ts";
import {
	type AtomicIo,
	createOutbox,
	type Envelope,
	type OutboxPolicy,
} from "../../src/protocol/index.ts";
import { fakePi } from "./fake-pi.ts";

export const POLICY: OutboxPolicy = {
	now: 1_000,
	retentionMs: 0,
	maxEntries: 50,
};

/** 两个宿主会话身份：传同一个 dir 就是缺陷场景——各自跑、共用一份 outbox.json。 */
export const SESSION_A = "session-a";
export const SESSION_B = "session-b";

export const alpha: Envelope = {
	id: "alpha",
	status: "done",
	summary: "did it",
	paths: {},
	runKey: "k-alpha",
	seq: 1,
};

export const beta: Envelope = {
	id: "beta",
	status: "needs_input",
	questions: [{ question: "which branch?", options: ["main", "next"] }],
	paths: {},
	runKey: "k-beta",
	seq: 1,
};

/** 投递闸门夹具：真实 outbox + 假 pi，忙闲与写盘失败都能从外面拨。 */
export function deliveryEnv(
	options: {
		busy?: boolean;
		failSends?: number;
		dir?: string;
		sessionId?: string;
	} = {},
) {
	const dir = options.dir ?? mkdtempSync(join(tmpdir(), "pi-herdr-deliver-"));
	const broken = { writes: false };
	const io: AtomicIo = {
		async rename(from, to) {
			if (broken.writes) {
				const error: NodeJS.ErrnoException = new Error("ENOENT");
				error.code = "ENOENT";
				throw error;
			}
			await rename(from, to);
		},
		delay: async () => undefined,
	};
	const outbox = createOutbox(join(dir, "outbox.json"), io);
	const fake = fakePi();
	let busy = options.busy ?? false;
	let failures = options.failSends ?? 0;
	let sessionId = options.sessionId ?? SESSION_A;
	const pi = {
		...fake.pi,
		sendMessage(
			message: Parameters<typeof fake.pi.sendMessage>[0],
			sendOptions?: Parameters<typeof fake.pi.sendMessage>[1],
		) {
			if (failures > 0) {
				failures -= 1;
				throw new Error("send failed");
			}
			fake.pi.sendMessage(message, sendOptions);
		},
	};
	const delivery = createDelivery({
		pi,
		outbox,
		policy: () => POLICY,
		sessionId: () => sessionId,
		isBusy: () => busy,
		onAckError: (error) => fake.ctx.ui.notify(String(error), "error"),
	});
	return {
		...fake,
		dir,
		outbox,
		delivery,
		breakWrites: (value: boolean) => {
			broken.writes = value;
		},
		setBusy: (value: boolean) => {
			busy = value;
		},
		setSessionId: (value: string) => {
			sessionId = value;
		},
	};
}
