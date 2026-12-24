import { afterEach, describe, expect, it, vi } from "vitest";
import type {
	RunService,
	StopOptions,
	StopResult,
} from "../../src/run/index.ts";
import { ToolError } from "../../src/run/index.ts";
import { createSubagentTool } from "../../src/tool/index.ts";
import { testConfig } from "../support/config.ts";

function stubService(overrides: Partial<RunService> = {}) {
	const base: RunService = {
		spawn: async () => ({
			id: "alpha",
			runKey: "1700000000000-00000000-alpha",
			status: "running",
			paneId: "w1:p1",
			sessionFile: "/runs/1700000000000-00000000-alpha/session.jsonl",
			runDir: "/runs/1700000000000-00000000-alpha",
		}),
		steer: async (id) => ({ id, status: "running" }),
		stop: async (id) => ({
			id,
			status: "cancelled",
			worktreeCleanup: "not_applicable",
		}),
		inspect: () => [],
		onBatch: () => undefined,
		shutdown: () => undefined,
		closeChildren: async () => ({ failed: [] }),
	};
	const service = { ...base, ...overrides };
	return () => service;
}

const tool = (service: () => RunService, inHerdr = true) =>
	createSubagentTool({ config: testConfig(), service, inHerdr }) as unknown as {
		execute(
			id: string,
			params: unknown,
		): Promise<{ content: Array<{ text: string }>; isError: boolean }>;
	};

afterEach(() => {
	vi.restoreAllMocks();
});

describe("subagent tool", () => {
	it("returns the spawn envelope as JSON plus a dispatch note", async () => {
		const result = await tool(stubService()).execute("call", {
			action: "spawn",
			id: "alpha",
			objective: "go",
		});

		const [envelope, note] = (result.content[0]?.text ?? "").split("\n");
		expect(result.isError).toBe(false);
		expect(JSON.parse(envelope ?? "")).toEqual({
			id: "alpha",
			status: "running",
		});
		expect(note).toBe(
			"Do not repeat the delegated work. Do other work or end the turn.",
		);
	});

	it("prints no blank line when the spawn note is cleared", async () => {
		const config = testConfig({
			guidance: { subagent: { spawnNote: "" } },
		});
		const custom = createSubagentTool({
			config,
			service: stubService(),
			inHerdr: true,
		});
		const result = await (
			custom as unknown as {
				execute(
					id: string,
					params: unknown,
				): Promise<{ content: Array<{ text: string }> }>;
			}
		).execute("call", { action: "spawn", id: "alpha", objective: "go" });

		expect(result.content[0]?.text).toBe('{"id":"alpha","status":"running"}');
	});

	it("takes the spawn note and description from guidance", async () => {
		const config = testConfig({
			guidance: {
				subagent: { description: "Custom.", spawnNote: "Awaiting." },
			},
		});
		const custom = createSubagentTool({
			config,
			service: stubService(),
			inHerdr: true,
		});

		expect(custom.description).toBe("Custom.");
		const result = await (
			custom as unknown as {
				execute(
					id: string,
					params: unknown,
				): Promise<{
					content: Array<{ text: string }>;
				}>;
			}
		).execute("call", { action: "spawn", id: "alpha", objective: "go" });
		expect((result.content[0]?.text ?? "").split("\n")[1]).toBe("Awaiting.");
	});

	it("forwards steer and stop arguments", async () => {
		const steer = vi.fn(async (id: string) => ({
			id,
			status: "running" as const,
		}));
		const stopped = vi.fn(
			async (id: string, _options?: StopOptions): Promise<StopResult> => ({
				id,
				status: "cancelled",
				worktreeCleanup: "not_applicable",
			}),
		);
		const service = stubService({ steer, stop: stopped });

		await tool(service).execute("call", {
			action: "steer",
			id: "alpha",
			message: "left",
		});
		const stoppedResult = await tool(service).execute("call", {
			action: "stop",
			id: "alpha",
			removeWorktree: true,
		});

		expect(steer).toHaveBeenCalledWith("alpha", "left");
		expect(stopped).toHaveBeenCalledWith("alpha", {
			removeWorktree: true,
		});
		expect(JSON.parse(stoppedResult.content[0]?.text ?? "")).toEqual({
			id: "alpha",
			status: "cancelled",
			worktreeCleanup: "not_applicable",
		});
	});

	it("rejects spawn without objective before touching the service", async () => {
		const spawn = vi.fn();
		const result = await tool(stubService({ spawn })).execute("call", {
			action: "spawn",
			id: "alpha",
		});

		expect(spawn).not.toHaveBeenCalled();
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("invalid_params");
	});

	it("passes the inspect id through", async () => {
		const inspect = vi.fn(() => []);
		await tool(stubService({ inspect })).execute("call", {
			action: "inspect",
			id: "alpha",
		});

		expect(inspect).toHaveBeenCalledWith("alpha");
	});

	it("drops internal handles from every action", async () => {
		const service = stubService({
			inspect: () => [
				{
					id: "alpha",
					runKey: "1700000000000-00000000-alpha",
					status: "running",
					cwd: "/repo",
					paneId: "w1:p1",
					sessionFile: "/runs/1700000000000-00000000-alpha/session.jsonl",
					runDir: "/runs/1700000000000-00000000-alpha",
				},
			],
		});

		const spawned = await tool(service).execute("call", {
			action: "spawn",
			id: "alpha",
			objective: "go",
		});
		const viewed = await tool(service).execute("call", {
			action: "inspect",
			id: "alpha",
		});

		expect(spawned.content[0]?.text ?? "").not.toContain("paneId");
		expect(spawned.content[0]?.text ?? "").not.toContain("sessionFile");
		// runKey 只进内存记录，模型面看不到。
		expect(spawned.content[0]?.text ?? "").not.toContain("runKey");
		expect(viewed.content[0]?.text ?? "").toBe(
			JSON.stringify([{ id: "alpha", status: "running", cwd: "/repo" }]),
		);
	});

	it("turns a tool error into a failure result", async () => {
		const service = stubService({
			spawn: async () => {
				throw new ToolError(
					"duplicate_id",
					'a run named "alpha" already exists in this session',
				);
			},
		});

		const result = await tool(service).execute("call", {
			action: "spawn",
			id: "alpha",
			objective: "go",
		});

		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toBe(
			'duplicate_id: a run named "alpha" already exists in this session',
		);
	});

	it("refuses to work outside herdr", async () => {
		const service = vi.fn(stubService());

		const result = await tool(service, false).execute("call", {
			action: "inspect",
		});

		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("not_in_herdr");
		expect(service).not.toHaveBeenCalled();
	});
});
