import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	alpha,
	beta,
	deliveryEnv,
	POLICY,
	SESSION_A,
	SESSION_B,
} from "../support/delivery-env.ts";

/** 两个 pi 会话同时跑、共用一份 <dataDir>/outbox.json：各自只投、只清自己的条目。 */
function shared() {
	const dir = mkdtempSync(join(tmpdir(), "pi-herdr-shared-"));
	return {
		a: deliveryEnv({ dir, busy: true, sessionId: SESSION_A }),
		b: deliveryEnv({ dir, busy: true, sessionId: SESSION_B }),
	};
}

describe("createDelivery on a shared outbox", () => {
	it("delivers only the current session's entries and leaves the rest on disk", async () => {
		const { a, b } = shared();
		await a.delivery.stage([alpha]);
		await b.delivery.stage([beta]);

		b.setBusy(false);
		await b.delivery.flush();

		expect(b.messages).toHaveLength(1);
		expect(b.messages[0]?.message.content).toContain(
			"[subagent beta] needs_input",
		);
		expect(a.messages).toEqual([]);
		expect(
			(await a.outbox.read(POLICY)).map((entry) => entry.envelope.id),
		).toEqual(["alpha"]);

		a.setBusy(false);
		await a.delivery.flush();

		expect(a.messages).toHaveLength(1);
		expect(a.messages[0]?.message.content).toContain("[subagent alpha] done");
		expect(await a.outbox.read(POLICY)).toEqual([]);
	});

	it("sends nothing when the current session has no entry of its own", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pi-herdr-shared-"));
		const a = deliveryEnv({ dir, busy: true, sessionId: SESSION_A });
		const b = deliveryEnv({ dir, sessionId: SESSION_B });
		await a.delivery.stage([alpha]);

		await b.delivery.flush();

		expect(b.messages).toEqual([]);
		expect(
			(await b.outbox.read(POLICY)).map((entry) => entry.envelope.id),
		).toEqual(["alpha"]);
	});

	it("counts the same settlement as one entry per session and delivers each once", async () => {
		const { a, b } = shared();
		await a.delivery.stage([alpha]);
		await b.delivery.stage([alpha]);

		expect(await a.outbox.read(POLICY)).toHaveLength(2);

		b.setBusy(false);
		await b.delivery.flush();
		a.setBusy(false);
		await a.delivery.flush();

		expect(b.messages).toHaveLength(1);
		expect(a.messages).toHaveLength(1);
		expect(await a.outbox.read(POLICY)).toEqual([]);
	});
});
