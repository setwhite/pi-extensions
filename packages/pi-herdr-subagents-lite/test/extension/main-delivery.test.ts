import { readdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	createOutbox,
	type Envelope,
	type OutboxPolicy,
} from "../../src/protocol/index.ts";
import { MAIN_SESSION_ID } from "../support/fake-pi.ts";
import { mainEnv, outboxEntries } from "../support/main-env.ts";
import { waitFor } from "../support/pump.ts";

const POLICY: OutboxPolicy = {
	now: Date.now(),
	retentionMs: 0,
	maxEntries: 50,
};
const OTHER_SESSION = "session-other";

const alpha: Envelope = {
	id: "alpha",
	status: "done",
	summary: "did it",
	paths: {},
	runKey: "k-alpha",
	seq: 1,
};

type Executable = { execute(id: string, params: unknown): Promise<unknown> };

describe("main delivery", () => {
	it("stages a settlement while a turn runs and delivers it once on agent_settled", async () => {
		const env = mainEnv();
		await env.fire("session_start", { type: "session_start", reason: "new" });
		await (env.tools[0] as unknown as Executable).execute("call", {
			action: "spawn",
			id: "alpha",
			objective: "review the diff",
		});
		await env.fire("agent_start", { type: "agent_start" });

		const runKey = readdirSync(env.runsDir)[0] ?? "";
		await writeFile(
			join(env.runsDir, runKey, "result.json"),
			JSON.stringify({
				seq: 1,
				state: "turn_end",
				text: "finished the review",
			}),
		);
		env.fake.resolveWait("idle");
		await waitFor(() => outboxEntries(env.outboxFile).length > 0);

		expect(env.messages).toEqual([]);

		await env.fire("agent_settled", { type: "agent_settled" });

		expect(env.messages).toHaveLength(1);
		expect(env.messages[0]?.message.content).toContain("[subagent alpha] done");
		expect(env.messages[0]?.message.content).toContain("finished the review");
		expect(outboxEntries(env.outboxFile)).toEqual([]);
	});

	it("saves the result before closing a pane even if shutdown interrupts cleanup", async () => {
		const env = mainEnv({ aggregateWindowMs: 10_000 });
		await env.fire("session_start", { type: "session_start", reason: "new" });
		await (env.tools[0] as unknown as Executable).execute("call", {
			action: "spawn",
			id: "alpha",
			objective: "review",
		});
		const release = env.fake.holdNext("closePane");
		try {
			const key = readdirSync(env.runsDir)[0] ?? "";
			await writeFile(
				join(env.runsDir, key, "result.json"),
				JSON.stringify({ seq: 1, state: "turn_end", text: "saved" }),
			);
			env.fake.resolveWait("idle");
			await waitFor(() => env.fake.calls.includes("closePane"));
			await env.fire("session_shutdown", {
				type: "session_shutdown",
				reason: "quit",
			});
			expect(outboxEntries(env.outboxFile)).toHaveLength(1);
		} finally {
			release();
		}
		await env.fire("session_start", {
			type: "session_start",
			reason: "resume",
		});
		expect(env.messages[0]?.message.content).toContain("saved");
	});

	it("reports an outbox write failure and leaves the completed pane available", async () => {
		const env = mainEnv({ aggregateWindowMs: 0 });
		await env.fire("session_start", { type: "session_start", reason: "new" });
		await (env.tools[0] as unknown as Executable).execute("call", {
			action: "spawn",
			id: "alpha",
			objective: "review",
		});
		await writeFile(`${env.outboxFile}.d`, "not a directory");
		const key = readdirSync(env.runsDir)[0] ?? "";
		await writeFile(
			join(env.runsDir, key, "result.json"),
			JSON.stringify({ seq: 1, state: "turn_end", text: "saved" }),
		);
		env.fake.resolveWait("idle");
		await waitFor(() => env.notifications.length > 0);
		expect(env.notifications[0]?.message).toContain("alpha");
		expect(env.messages).toEqual([]);
		expect(env.fake.closedPanes).toEqual([]);
		await env.fire("session_shutdown", {
			type: "session_shutdown",
			reason: "quit",
		});
	});

	it("replays old questions and stalls as history without live instructions", async () => {
		const env = mainEnv();
		await createOutbox(env.outboxFile).add(
			MAIN_SESSION_ID,
			[
				{
					...alpha,
					status: "needs_input",
					questions: [{ question: "which branch?" }],
				},
				{ ...alpha, status: "running", notice: "stalled", silentMs: 30_000 },
			],
			POLICY,
		);
		await env.fire("session_start", {
			type: "session_start",
			reason: "reload",
		});
		const text = env.messages[0]?.message.content;
		expect(text).toContain("historical");
		expect(text).toContain("which branch?");
		expect(text).not.toContain("Steer, inspect, or stop");
		expect(text).not.toContain("pane is still open");
		expect(env.fake.calls).toEqual([]);
	});

	it("replays a settlement after quitting during the notification window", async () => {
		const env = mainEnv({ aggregateWindowMs: 10_000 });
		await env.fire("session_start", { type: "session_start", reason: "new" });
		await (env.tools[0] as unknown as Executable).execute("call", {
			action: "spawn",
			id: "alpha",
			objective: "review the diff",
		});
		await waitFor(() => env.fake.pendingWaits() === 1);
		const runKey = readdirSync(env.runsDir)[0] ?? "";
		await writeFile(
			join(env.runsDir, runKey, "result.json"),
			JSON.stringify({
				seq: 1,
				state: "turn_end",
				text: "finished the review",
			}),
		);
		env.fake.resolveWait("idle");
		await waitFor(() => env.fake.closedPanes.length === 1);

		await env.fire("session_shutdown", {
			type: "session_shutdown",
			reason: "quit",
		});
		expect(env.messages).toEqual([]);
		expect(outboxEntries(env.outboxFile)).toHaveLength(1);

		await env.fire("session_start", {
			type: "session_start",
			reason: "resume",
		});
		expect(env.messages).toHaveLength(1);
		expect(env.messages[0]?.message.content).toContain("finished the review");
	});

	it("replays an undelivered settlement on the next session start, only once", async () => {
		const env = mainEnv();
		await createOutbox(env.outboxFile).add(MAIN_SESSION_ID, [alpha], POLICY);

		await env.fire("session_start", {
			type: "session_start",
			reason: "resume",
		});

		expect(env.messages).toHaveLength(1);
		expect(outboxEntries(env.outboxFile)).toEqual([]);

		await env.fire("session_start", {
			type: "session_start",
			reason: "reload",
		});

		expect(env.messages).toHaveLength(1);
	});

	it("leaves another session's entries on disk and sends nothing", async () => {
		const env = mainEnv();
		await createOutbox(env.outboxFile).add(OTHER_SESSION, [alpha], POLICY);

		await env.fire("session_start", { type: "session_start", reason: "new" });

		expect(env.messages).toEqual([]);
		expect(outboxEntries(env.outboxFile)).toHaveLength(1);
	});

	it("switches to the new session when session_start fires again", async () => {
		const env = mainEnv();
		await createOutbox(env.outboxFile).add(OTHER_SESSION, [alpha], POLICY);
		await env.fire("session_start", { type: "session_start", reason: "new" });
		expect(env.messages).toEqual([]);

		env.setSessionId(OTHER_SESSION);
		await env.fire("session_start", {
			type: "session_start",
			reason: "reload",
		});

		expect(env.messages).toHaveLength(1);
		expect(env.messages[0]?.message.content).toContain("[subagent alpha] done");
		expect(outboxEntries(env.outboxFile)).toEqual([]);
	});

	it("does not deliver anything on shutdown", async () => {
		const env = mainEnv();
		await env.fire("session_start", { type: "session_start", reason: "new" });
		await env.fire("agent_start", { type: "agent_start" });
		await createOutbox(env.outboxFile).add(MAIN_SESSION_ID, [alpha], POLICY);

		await env.fire("session_shutdown", {
			type: "session_shutdown",
			reason: "quit",
		});

		expect(env.messages).toEqual([]);
		expect(outboxEntries(env.outboxFile)).toHaveLength(1);
	});
});
