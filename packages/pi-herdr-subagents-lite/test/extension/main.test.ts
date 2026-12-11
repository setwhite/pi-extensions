import { existsSync, mkdirSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { HerdrClient } from "../../src/herdr/index.ts";
import { fakeClient } from "../support/fake-client.ts";
import { mainEnv } from "../support/main-env.ts";
import { waitFor } from "../support/pump.ts";

type Executable = {
	name: string;
	execute(
		id: string,
		params: unknown,
	): Promise<{ isError: boolean; content: Array<{ text: string }> }>;
};

describe("main extension", () => {
	it("registers the control tool on session start", async () => {
		const { fire, tools } = mainEnv();

		await fire("session_start", { type: "session_start", reason: "new" });

		expect(tools.map((tool) => tool.name)).toEqual(["subagent"]);
	});

	it("creates one herdr client on concurrent first calls, not on session start", async () => {
		const createClient = vi.fn(() => fakeClient().client);
		const { fire, tools } = mainEnv({}, { createClient });

		await fire("session_start", { type: "session_start", reason: "new" });

		expect(createClient).not.toHaveBeenCalled();
		const tool = tools[0] as unknown as Executable;
		await Promise.all([
			tool.execute("first", { action: "inspect" }),
			tool.execute("second", { action: "inspect" }),
		]);
		expect(createClient).toHaveBeenCalledTimes(1);
	});

	it("closes a client that finishes opening after session shutdown", async () => {
		let resolveClient!: (client: HerdrClient) => void;
		const client = new Promise<HerdrClient>((resolve) => {
			resolveClient = resolve;
		});
		const createClient = vi.fn(() => client);
		const { fake, fire, tools } = mainEnv({}, { createClient });
		await fire("session_start", { type: "session_start", reason: "new" });
		const tool = tools[0] as unknown as Executable;
		const rejected = expect(
			tool.execute("call", { action: "inspect" }),
		).rejects.toThrow("subagent session has ended");
		await waitFor(() => createClient.mock.calls.length > 0);

		await fire("session_shutdown", {
			type: "session_shutdown",
			reason: "quit",
		});
		resolveClient(fake.client);

		await rejected;
		expect(fake.calls).toEqual(["close"]);
	});

	it("prunes expired run directories only on first use", async () => {
		const { fire, tools, runsDir } = mainEnv({ runRetentionMs: 1000 });
		const expired = join(runsDir, "expired");
		mkdirSync(expired, { recursive: true });
		utimesSync(expired, 0, 0);

		await fire("session_start", { type: "session_start", reason: "new" });

		expect(existsSync(expired)).toBe(true);
		await (tools[0] as unknown as Executable).execute("call", {
			action: "inspect",
		});
		expect(existsSync(expired)).toBe(false);
	});

	it("registers the tool without a client outside herdr", async () => {
		const createClient = vi.fn((): HerdrClient => {
			throw new Error(
				"HERDR_SOCKET_PATH is not set; run pi inside a herdr pane",
			);
		});
		const { fire, tools, notifications } = mainEnv(
			{},
			{ inHerdr: false, createClient },
		);

		await fire("session_start", { type: "session_start", reason: "new" });

		expect(createClient).not.toHaveBeenCalled();
		expect(tools.map((tool) => tool.name)).toEqual(["subagent"]);
		const result = await (tools[0] as unknown as Executable).execute("call", {
			action: "spawn",
			id: "alpha",
			objective: "x",
		});
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("not_in_herdr");

		await fire("session_shutdown", {
			type: "session_shutdown",
			reason: "quit",
		});
		expect(notifications).toEqual([]);
	});

	it("registers nothing when disabled", async () => {
		const { fire, tools } = mainEnv({ enabled: false });

		await fire("session_start", { type: "session_start", reason: "new" });

		expect(tools).toEqual([]);
	});

	it("closes child panes and the socket on quit", async () => {
		const { fire, tools, fake } = mainEnv();
		await fire("session_start", { type: "session_start", reason: "new" });
		const tool = tools[0] as unknown as Executable;
		await tool.execute("call", {
			action: "spawn",
			id: "alpha",
			objective: "x",
		});

		await fire("session_shutdown", {
			type: "session_shutdown",
			reason: "quit",
		});

		expect(fake.closedPanes).toEqual(["w1:p1"]);
		expect(fake.calls).toContain("close");
	});

	it("leaves children alone when the reason is not configured", async () => {
		const { fire, tools, fake } = mainEnv({ closeChildrenOn: ["quit"] });
		await fire("session_start", { type: "session_start", reason: "new" });
		const tool = tools[0] as unknown as Executable;
		await tool.execute("call", {
			action: "spawn",
			id: "alpha",
			objective: "x",
		});

		await fire("session_shutdown", {
			type: "session_shutdown",
			reason: "reload",
		});

		expect(fake.closedPanes).toEqual([]);
		expect(fake.calls).toContain("close");
	});
});
