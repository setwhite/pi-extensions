import { readdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { TurnEndResult } from "../../src/extension/types.ts";
import { createOutbox } from "../../src/protocol/index.ts";
import { alpha, POLICY } from "../support/delivery-env.ts";
import { MAIN_SESSION_ID } from "../support/fake-pi.ts";
import { type MainEnv, mainEnv, outboxEntries } from "../support/main-env.ts";
import { waitFor } from "../support/pump.ts";

type Executable = { execute(id: string, params: unknown): Promise<unknown> };

function execute(env: MainEnv): Executable {
	return env.tools[0] as unknown as Executable;
}

async function start(env: MainEnv): Promise<void> {
	await env.fire("session_start", { type: "session_start", reason: "new" });
}

async function spawn(env: MainEnv, id: string): Promise<void> {
	await execute(env).execute("call", {
		action: "spawn",
		id,
		objective: "x",
	});
}

function runDir(env: MainEnv, id: string): string {
	const key = readdirSync(env.runsDir).find((name) => name.endsWith(`-${id}`));
	if (key === undefined) {
		throw new Error(`no run dir for ${id}`);
	}
	return join(env.runsDir, key);
}

async function settle(env: MainEnv, id: string, text: string): Promise<void> {
	await writeFile(
		join(runDir(env, id), "result.json"),
		JSON.stringify({ seq: 1, state: "turn_end", text }),
	);
}

function firstResult(results: unknown[]): TurnEndResult {
	const result = results[0] as TurnEndResult | undefined;
	if (result === undefined) {
		throw new Error("turn_end returned no result");
	}
	return result;
}

function injected(result: TurnEndResult) {
	const last = result.entries.at(-1);
	if (
		!last ||
		typeof last !== "object" ||
		!("type" in last) ||
		last.type !== "custom_message" ||
		!("content" in last)
	)
		throw new Error("missing injected message");
	return last.content;
}

describe("turn_end settlement injection", () => {
	it("injects a settlement into the running tool loop", async () => {
		const env = mainEnv();
		await start(env);
		await spawn(env, "alpha");
		await env.fire("agent_start", { type: "agent_start" });
		await settle(env, "alpha", "finished the review");
		env.fake.resolveWait("idle");
		await waitFor(() => outboxEntries(env.outboxFile).length > 0);

		const result = firstResult(
			await env.fire("turn_end", { type: "turn_end", outcome: "completed" }),
		);

		expect(result.continue).toBe(true);
		expect(result.entries).toHaveLength(1);
		expect(result.entries[0]).toMatchObject({
			type: "custom_message",
			customType: "subagent_result",
			display: true,
		});
		expect(injected(result)).toContain("[subagent alpha] done");
		expect(injected(result)).toContain("finished the review");
		expect(outboxEntries(env.outboxFile)).toEqual([]);
		expect(env.messages).toEqual([]);

		await env.fire("agent_settled", { type: "agent_settled" });
		expect(env.messages).toEqual([]);
	});

	it("preserves earlier extensions' proposed entries before appending a live question", async () => {
		const env = mainEnv();
		await start(env);
		await spawn(env, "alpha");
		await env.fire("agent_start", { type: "agent_start" });
		await writeFile(
			join(runDir(env, "alpha"), "result.json"),
			JSON.stringify({
				seq: 1,
				state: "needs_input",
				questions: [{ question: "branch?" }],
			}),
		);
		env.fake.resolveWait("idle");
		await waitFor(() => outboxEntries(env.outboxFile).length === 1);
		const earlier = { type: "custom", customType: "other", data: 1 };
		const result = firstResult(
			await env.fire("turn_end", {
				type: "turn_end",
				outcome: "completed",
				entries: [earlier],
			}),
		);
		expect(result.entries[0]).toEqual(earlier);
		expect(injected(result)).toContain("[subagent alpha] needs_input");
		expect(injected(result)).not.toContain("historical");
	});

	it("does not attach an old question to a new run with the same id", async () => {
		const env = mainEnv();
		await start(env);
		await spawn(env, "alpha");
		await env.fire("agent_start", { type: "agent_start" });
		await createOutbox(env.outboxFile).add(
			MAIN_SESSION_ID,
			[
				{
					...alpha,
					status: "needs_input",
					questions: [{ question: "old question?" }],
				},
			],
			POLICY,
		);
		const message = injected(
			firstResult(
				await env.fire("turn_end", {
					type: "turn_end",
					outcome: "completed",
				}),
			),
		);
		expect(message).toContain("historical");
		expect(message).toContain("old question?");
		await env.fire("session_shutdown", {
			type: "session_shutdown",
			reason: "quit",
		});
	});

	it("merges multiple settlements into one injected message", async () => {
		const env = mainEnv();
		await start(env);
		await spawn(env, "alpha");
		await spawn(env, "beta");
		await env.fire("agent_start", { type: "agent_start" });
		await settle(env, "alpha", "alpha done");
		await settle(env, "beta", "beta done");
		env.fake.resolveWait("idle");
		await waitFor(() => outboxEntries(env.outboxFile).length === 2);

		const result = firstResult(
			await env.fire("turn_end", { type: "turn_end", outcome: "completed" }),
		);

		expect(result.entries).toHaveLength(1);
		expect(injected(result)).toContain("[subagent alpha] done");
		expect(injected(result)).toContain("[subagent beta] done");
		expect(outboxEntries(env.outboxFile)).toEqual([]);
	});

	it("returns undefined when the outbox is empty", async () => {
		const env = mainEnv();
		await start(env);

		const results = await env.fire("turn_end", {
			type: "turn_end",
			outcome: "completed",
		});

		expect(results).toEqual([undefined]);
	});

	it("keeps the outbox untouched when the turn is aborted", async () => {
		const env = mainEnv();
		await start(env);
		await env.fire("agent_start", { type: "agent_start" });
		await createOutbox(env.outboxFile).add(MAIN_SESSION_ID, [alpha], POLICY);

		const results = await env.fire("turn_end", {
			type: "turn_end",
			outcome: "aborted",
		});

		expect(results).toEqual([undefined]);
		expect(outboxEntries(env.outboxFile)).toHaveLength(1);
		expect(env.messages).toEqual([]);
	});

	it("still wakes an idle parent with sendMessage", async () => {
		const env = mainEnv();
		await start(env);
		await spawn(env, "alpha");
		await settle(env, "alpha", "idle reply");
		env.fake.resolveWait("idle");

		await waitFor(
			() =>
				env.messages.length === 1 && outboxEntries(env.outboxFile).length === 0,
		);

		expect(env.messages[0]?.message.content).toContain("[subagent alpha] done");
		expect(env.messages[0]?.message.content).toContain("idle reply");
	});

	it("flushes an envelope that lands after turn_end on agent_settled", async () => {
		const env = mainEnv();
		await start(env);
		await env.fire("agent_start", { type: "agent_start" });
		const results = await env.fire("turn_end", {
			type: "turn_end",
			outcome: "completed",
		});
		expect(results).toEqual([undefined]);

		await createOutbox(env.outboxFile).add(MAIN_SESSION_ID, [alpha], POLICY);
		await env.fire("agent_settled", { type: "agent_settled" });

		expect(env.messages).toHaveLength(1);
		expect(outboxEntries(env.outboxFile)).toEqual([]);
	});
});
