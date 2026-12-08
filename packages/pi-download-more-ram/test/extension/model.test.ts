import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createWiring } from "../../src/extension/index.ts";
import { fakeHost } from "./fake-host.ts";
import { branchOf, type MessageSpec } from "./fixture.ts";

/**
 * 后台模型调用走真实 askViaRegistry：只把 ctx.modelRegistry 换成替身，
 * 断言命中宿主的 streamSimple 与它收到的 options。
 */
const USAGE = {
	input: 100,
	output: 60,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 160,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const REPLY = "topic: build log\nfacts:\n- exit code: 1";

const temps: string[] = [];

afterEach(async () => {
	for (const dir of temps.splice(0))
		await rm(dir, { recursive: true, force: true });
});

/** 24 条 400 token 的条目，水位线 128000 下 130000 达线。 */
function turns(): MessageSpec[] {
	const specs: MessageSpec[] = [];
	for (let index = 0; index < 24; index += 1) {
		specs.push({
			id: `e${index}`,
			role: index % 6 === 0 ? "user" : "assistant",
			tokens: 400,
		});
	}
	return specs;
}

/** 一条模型回复：内容与 stopReason 由用例决定。 */
interface Reply {
	text?: string;
	stopReason?: "stop" | "error" | "aborted" | "length";
	errorMessage?: string;
}

interface RegistryCall {
	api: "complete" | "streamSimple";
	ref: string;
	context: Record<string, unknown>;
	options: Record<string, unknown>;
}

/**
 * modelRegistry 替身：complete 与 streamSimple 都实现，各自记下 model、context 与
 * options，reply 决定该次调用的结果 —— 用哪条宿主 API 也是被测契约的一部分。
 */
function registryStub(reply: (ref: string) => Reply, reasoning = true) {
	const calls: RegistryCall[] = [];
	const messageOf = (picked: Reply) => ({
		role: "assistant",
		content: [{ type: "text", text: picked.text ?? REPLY }],
		usage: USAGE,
		stopReason: picked.stopReason ?? "stop",
		errorMessage: picked.errorMessage,
	});
	const record = (
		api: RegistryCall["api"],
		model: { provider: string; id: string },
		context: unknown,
		options: unknown,
	): string => {
		calls.push({
			api,
			ref: `${model.provider}/${model.id}`,
			context: context as Record<string, unknown>,
			options: options as Record<string, unknown>,
		});
		return calls.at(-1)?.ref ?? "";
	};
	const registry = {
		find(provider: string, modelId: string) {
			return { provider, id: modelId, name: modelId, reasoning };
		},
		getAvailable: () => [],
		async complete(
			model: { provider: string; id: string },
			context: unknown,
			options: unknown,
		) {
			return messageOf(reply(record("complete", model, context, options)));
		},
		streamSimple(
			model: { provider: string; id: string },
			context: unknown,
			options: unknown,
		) {
			const picked = messageOf(
				reply(record("streamSimple", model, context, options)),
			);
			return { result: async () => picked };
		},
	};
	return { registry, calls };
}

async function session(
	config: unknown,
	reply: (ref: string) => Reply,
	options: { sessionId?: string; reasoning?: boolean } = {},
): Promise<{ calls: RegistryCall[]; summary: string; failed: string }> {
	const dir = await mkdtemp(join(tmpdir(), "pi-ram-model-"));
	temps.push(dir);
	await mkdir(join(dir, "pi-download-more-ram"), { recursive: true });
	await writeFile(
		join(dir, "pi-download-more-ram", "config.json"),
		JSON.stringify(config),
		"utf8",
	);
	const { registry, calls } = registryStub(reply, options.reasoning ?? true);
	const host = fakeHost({
		branch: branchOf(turns()),
		usage: { tokens: 130_000, contextWindow: 200_000 },
		registry,
		...(options.sessionId === undefined
			? {}
			: { sessionId: options.sessionId }),
	});
	createWiring({
		env: { PI_CODING_AGENT_DIR: dir },
		gitStatus: async () => undefined,
	})(host.host);
	await host.fire("session_start", { reason: "startup" });
	const results = await host.fire("agent_before_settle", {
		outcome: "completed",
	});
	const entries = (
		results[0] as { entries: { type: string; summary?: string }[] }
	)?.entries;
	return {
		calls,
		summary:
			entries?.find((entry) => entry.type === "compaction")?.summary ?? "",
		failed: host.notifications.at(-1)?.message ?? "",
	};
}

/** 24 条 400 token 足够切：hotZone 调小，否则默认 minTokens 16000 挡在切点前。 */
const HOT_ZONE = { minTokens: 500, minTurns: 2, maxTokens: 64_000 };

const BASE = {
	hotZone: HOT_ZONE,
	summarizer: { models: ["fake/model"], retries: 0 },
};

describe("background model options", () => {
	it("keeps the provider default when summarizer.reasoning is unset", async () => {
		const { calls, summary } = await session(BASE, () => ({}));

		expect(calls.map((call) => call.ref)).toEqual(["fake/model"]);
		expect(calls.map((call) => call.api)).toEqual(["streamSimple"]);
		expect(Object.keys(calls[0]?.context ?? {})).toEqual(["messages"]);
		expect("reasoning" in (calls[0]?.options ?? {})).toBe(false);
		expect(calls[0]?.options.signal).toBeInstanceOf(AbortSignal);
		expect(summary).toContain("exit code: 1");
	});

	it("routes every background call through a derived session id without prompt cache", async () => {
		const { calls } = await session(BASE, () => ({}));

		// 宿主只从 options.sessionId 生成 x-opencode-session；缺了就是 400 MissingSessionID。
		expect(calls[0]?.options.sessionId).toBe("session-1-ram");
		expect(calls[0]?.options.sessionId).not.toBe("session-1");
		// 一次性摘要不写 prompt cache：宿主自己的压缩路径同样传 none。
		expect(calls[0]?.options.cacheRetention).toBe("none");
		// 鉴权头由宿主的 prepareRequest 合并，扩展再传会覆盖它。
		expect("headers" in (calls[0]?.options ?? {})).toBe(false);
	});

	it("keeps one routing id across every call of a session", async () => {
		const { calls } = await session(
			{
				hotZone: HOT_ZONE,
				summarizer: {
					models: ["fake/model"],
					retries: 0,
					chunkMaxTokens: 2_000,
				},
			},
			() => ({}),
		);

		expect(calls.length).toBeGreaterThan(1);
		expect(new Set(calls.map((call) => call.options.sessionId)).size).toBe(1);
	});

	it("derives a random routing id when the host has no session id", async () => {
		const { calls } = await session(BASE, () => ({}), { sessionId: "" });
		const id = calls[0]?.options.sessionId;

		expect(typeof id).toBe("string");
		expect(id).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
	});

	it("sends no reasoning to a model that does not think", async () => {
		const { calls, summary } = await session(
			{
				hotZone: HOT_ZONE,
				summarizer: { models: ["fake/model"], retries: 0, reasoning: "high" },
			},
			() => ({}),
			{ reasoning: false },
		);

		expect("reasoning" in (calls[0]?.options ?? {})).toBe(false);
		expect(summary).toContain("exit code: 1");
	});

	it("sends the configured level to every model in the fallback chain", async () => {
		const failing = "fake/first";
		const { calls, summary, failed } = await session(
			{
				hotZone: HOT_ZONE,
				summarizer: { models: [failing, "fake/second"], reasoning: "high" },
			},
			(ref) =>
				ref === failing
					? {
							text: "provider said no",
							stopReason: "error",
							errorMessage: "boom",
						}
					: {},
		);

		expect(calls.map((call) => call.ref)).toEqual([failing, "fake/second"]);
		expect(calls.map((call) => call.api)).toEqual([
			"streamSimple",
			"streamSimple",
		]);
		expect(calls.map((call) => call.options.reasoning)).toEqual([
			"high",
			"high",
		]);
		expect(summary).toContain("exit code: 1");
		expect(summary).not.toContain("provider said no");
		expect(failed).toBe("");
	});

	it("omits reasoning for off, the way pi's own agent loop does", async () => {
		const { calls, summary } = await session(
			{
				hotZone: HOT_ZONE,
				summarizer: { models: ["fake/model"], reasoning: "off" },
			},
			() => ({}),
		);

		expect("reasoning" in (calls[0]?.options ?? {})).toBe(false);
		expect(summary).toContain("exit code: 1");
	});

	it("fails when the provider reports the reply as aborted", async () => {
		const { calls, summary, failed } = await session(BASE, () => ({
			text: "",
			stopReason: "aborted",
		}));

		expect(calls).toHaveLength(1);
		expect(summary).toBe("");
		expect(failed).toContain("summary failed (fake/model)");
	});

	it("fails when the output budget ran out before any text", async () => {
		const { summary, failed } = await session(BASE, () => ({
			text: "",
			stopReason: "length",
		}));

		expect(summary).toBe("");
		expect(failed).toContain("summary failed (fake/model)");
	});

	it("reports a chain where every provider reply is an error", async () => {
		const { calls, summary, failed } = await session(BASE, () => ({
			stopReason: "error",
			errorMessage: "boom",
		}));

		expect(calls).toHaveLength(1);
		expect(summary).toBe("");
		expect(failed).toContain("summary failed (fake/model)");
	});
});
