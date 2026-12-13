import { describe, expect, it } from "vitest";
import { alpha, beta, deliveryEnv, POLICY } from "../support/delivery-env.ts";

describe("createDelivery", () => {
	it("merges a batch into one message", async () => {
		const { delivery, messages } = deliveryEnv();

		await delivery.stage([alpha, beta]);

		expect(messages).toHaveLength(1);
		expect(messages[0]?.options).toEqual({
			triggerTurn: true,
			deliverAs: "followUp",
		});
		const content = messages[0]?.message.content ?? "";
		expect(content).toContain("[subagent alpha] done");
		expect(content).toContain("? which branch? [main | next]");
	});

	it("keeps session and run paths out of the model face", async () => {
		const { delivery, messages } = deliveryEnv();

		await delivery.stage([alpha]);

		const content = messages[0]?.message.content ?? "";
		expect(content).not.toContain("session:");
		expect(content).not.toContain(".jsonl");
		expect(content).not.toContain("/runs");
	});

	it("mentions the spilled full text", async () => {
		const { delivery, messages } = deliveryEnv();

		await delivery.stage([
			{
				id: "alpha",
				status: "done",
				summary: "head",
				truncated: true,
				paths: { output: "/runs/alpha/output.md" },
			},
		]);

		expect(messages[0]?.message.content).toContain(
			"full text: /runs/alpha/output.md\n(summary truncated; read the full text only if needed)",
		);
	});

	it("renders the stall notice and the structured error kind", async () => {
		const { delivery, messages } = deliveryEnv();

		await delivery.stage([
			{
				id: "alpha",
				status: "running",
				notice: "stalled",
				silentMs: 90_000,
				paths: {},
			},
			{
				id: "beta",
				status: "failed",
				errorKind: "rate_limited",
				summary: "429 too many requests",
				paths: {},
			},
		]);

		const content = messages[0]?.message.content ?? "";
		expect(content).toContain("[subagent alpha] running (stalled)");
		expect(content).toContain(
			"no new output for 90s; the pane is still open. Steer, inspect, or stop it.",
		);
		expect(content).toContain("[subagent beta] failed");
		expect(content).toContain(
			"error: rate_limited (rate limited; do not retry blindly)",
		);
		expect(content).toContain("429 too many requests");
	});

	it("sends nothing for an empty batch", async () => {
		const { delivery, messages, outbox } = deliveryEnv();

		await delivery.stage([]);

		expect(messages).toEqual([]);
		expect(await outbox.read(POLICY)).toEqual([]);
	});

	it("only writes the outbox while the agent is busy", async () => {
		const harnessed = deliveryEnv({ busy: true });

		await harnessed.delivery.stage([alpha, beta]);

		expect(harnessed.messages).toEqual([]);
		expect(
			(await harnessed.outbox.read(POLICY)).map((entry) => entry.envelope.id),
		).toEqual(["alpha", "beta"]);

		harnessed.setBusy(false);
		await harnessed.delivery.flush();

		expect(harnessed.messages).toHaveLength(1);
		expect(harnessed.messages[0]?.message.content).toContain(
			"[subagent alpha] done",
		);
		expect(await harnessed.outbox.read(POLICY)).toEqual([]);
	});

	it("keeps the entries when sendMessage throws and delivers them once", async () => {
		const { delivery, messages, outbox } = deliveryEnv({ failSends: 1 });

		await expect(delivery.stage([alpha])).rejects.toThrow("send failed");
		expect(messages).toEqual([]);
		expect(await outbox.read(POLICY)).toHaveLength(1);

		await delivery.flush();

		expect(messages).toHaveLength(1);
		expect(await outbox.read(POLICY)).toEqual([]);
	});

	it("keeps both entries when two settlements land at once", async () => {
		const harnessed = deliveryEnv({ busy: true });

		await Promise.all([
			harnessed.delivery.stage([alpha]),
			harnessed.delivery.stage([beta]),
		]);

		expect(
			(await harnessed.outbox.read(POLICY)).map((entry) => entry.envelope.id),
		).toEqual(["alpha", "beta"]);

		harnessed.setBusy(false);
		await harnessed.delivery.flush();

		expect(harnessed.messages).toHaveLength(1);
		expect(harnessed.messages[0]?.message.content).toContain(
			"[subagent beta] needs_input",
		);
		expect(await harnessed.outbox.read(POLICY)).toEqual([]);
	});

	it("delivers one settlement exactly once across repeated flushes", async () => {
		const { delivery, messages, outbox } = deliveryEnv();

		await delivery.stage([alpha]);
		await delivery.flush();
		await delivery.flush();

		expect(messages).toHaveLength(1);
		expect(await outbox.read(POLICY)).toEqual([]);
	});

	it("consumes a settlement only once across drain and flush", async () => {
		const harnessed = deliveryEnv({ busy: true });
		await harnessed.delivery.stage([alpha]);
		harnessed.setBusy(false);

		const [drained] = await Promise.all([
			harnessed.delivery.drain(),
			harnessed.delivery.flush(),
		]);

		const injected = drained === undefined ? 0 : 1;
		expect(injected + harnessed.messages.length).toBe(1);
		expect(await harnessed.outbox.read(POLICY)).toEqual([]);
	});

	it("returns the whole turn proposal even when only part of the batch is acknowledged", async () => {
		const env = deliveryEnv({ busy: true });
		await env.delivery.stage([alpha, beta]);
		const acknowledge = env.outbox.acknowledge;
		env.outbox.acknowledge = async (keys) => {
			await acknowledge(keys.slice(0, 1));
			throw new Error("ack failed");
		};
		const message = await env.delivery.drain();
		expect(message?.content).toContain("[subagent alpha] done");
		expect(message?.content).toContain("[subagent beta] needs_input");
		expect(env.notifications[0]?.message).toContain("ack failed");
		env.outbox.acknowledge = acknowledge;
		expect(await env.delivery.drain()).toBeUndefined();
		expect(await env.outbox.read(POLICY)).toEqual([]);
	});

	it("never sends the same settlement twice when clearing the outbox fails", async () => {
		const harnessed = deliveryEnv({ busy: true });
		await harnessed.delivery.stage([alpha]);
		harnessed.setBusy(false);
		harnessed.breakWrites(true);

		await expect(harnessed.delivery.flush()).rejects.toMatchObject({
			code: "ENOENT",
		});
		expect(harnessed.messages).toHaveLength(1);

		harnessed.breakWrites(false);
		await harnessed.delivery.flush();

		expect(harnessed.messages).toHaveLength(1);
		expect(await harnessed.outbox.read(POLICY)).toEqual([]);
	});
});
