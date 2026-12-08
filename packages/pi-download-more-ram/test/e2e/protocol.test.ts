import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type ExtensionContext,
	ModelRegistry,
	ModelRuntime,
} from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { createWiring } from "../../src/extension/index.ts";
import { fakeHost } from "../extension/fake-host.ts";
import { branchOf, type MessageSpec } from "../extension/fixture.ts";

/**
 * 真协议层契约：扩展 → 宿主 ModelRuntime → opencode-go 包装器 → openai-completions
 * → 最底层 fetch。只在 fetch 处截住请求，断言的是 provider 真正会发出去的头与 body。
 */
const ENDPOINT = "https://opencode.ai/inference/go/openai/v1/chat/completions";
const PROVIDER = "opencode-go";
const MODEL = "beam-contributor";
const REPLY = "facts:\n- exit code: 1";

interface Captured {
	url: string;
	headers: Record<string, string>;
	body: string;
}

/** 一条 OpenAI 兼容的 SSE 回复：文本块加一个带用量的收尾块。 */
function sseResponse(): Response {
	const chunks = [
		{
			id: "1",
			object: "chat.completion.chunk",
			created: 0,
			model: MODEL,
			choices: [
				{
					index: 0,
					delta: { content: REPLY },
					finish_reason: null,
				},
			],
		},
		{
			id: "1",
			object: "chat.completion.chunk",
			created: 0,
			model: MODEL,
			choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
			usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
		},
	];
	const body = `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`;
	return new Response(body, {
		status: 200,
		headers: { "content-type": "text/event-stream" },
	});
}

/** 只在最底层截请求：上层一切（鉴权、路由头、body 拼装）都走真实实现。 */
function recordingFetch(captured: Captured[]): typeof fetch {
	return async (input, init) => {
		captured.push({
			url: String(input),
			headers: Object.fromEntries(new Headers(init?.headers).entries()),
			body: typeof init?.body === "string" ? init.body : "",
		});
		return sseResponse();
	};
}

/** 静态凭据：不需要真实 API key，也不需要读 env。 */
const credentials = {
	async read(providerId: string) {
		return providerId === PROVIDER
			? { type: "api_key" as const, key: "test-key" }
			: undefined;
	},
	async list() {
		return [];
	},
	async modify() {
		return undefined;
	},
	async delete() {
		return;
	},
};

const temps: string[] = [];

afterEach(async () => {
	for (const dir of temps.splice(0))
		await rm(dir, { recursive: true, force: true });
});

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

interface Harness {
	requests: Captured[];
	/** 对照组：同一条模型、同一条链路，只把 cacheRetention 换回默认值。 */
	control: () => Promise<Record<string, unknown>>;
}

async function run(reasoning: string | undefined): Promise<Harness> {
	const directory = await mkdtemp(join(tmpdir(), "pi-ram-protocol-"));
	temps.push(directory);
	await mkdir(join(directory, "pi-download-more-ram"), { recursive: true });
	await writeFile(
		join(directory, "pi-download-more-ram", "config.json"),
		JSON.stringify({
			hotZone: { minTokens: 500, minTurns: 2, maxTokens: 64_000 },
			prewarm: { enabled: false },
			summarizer: {
				models: [`${PROVIDER}/${MODEL}`],
				retries: 0,
				...(reasoning === undefined ? {} : { reasoning }),
			},
		}),
		"utf8",
	);

	const runtime = await ModelRuntime.create({
		credentials: credentials as never,
		modelsPath: null,
		refreshOnCreate: false,
	});
	const registry = new ModelRegistry(runtime);
	const captured: Captured[] = [];
	const fetchImpl = recordingFetch(captured);
	// prompt_cache_key 默认只发给 openai.com；这里显式打开，好让「没写缓存」可被观察。
	const modelOf = (provider: string, modelId: string) => {
		const found = registry.find(provider, modelId);
		return found === undefined
			? undefined
			: ({
					...found,
					compat: { ...found.compat, promptCacheKeyMode: "enabled" as const },
				} as ReturnType<ModelRegistry["find"]>);
	};
	const stream = (
		model: Parameters<ModelRegistry["streamSimple"]>[0],
		context: Parameters<ModelRegistry["streamSimple"]>[1],
		options: Parameters<ModelRegistry["streamSimple"]>[2],
	) => registry.streamSimple(model, context, { ...options, fetch: fetchImpl });

	const host = fakeHost({
		sessionId: "session-1",
		branch: branchOf(turns()),
		usage: { tokens: 130_000, contextWindow: 200_000 },
		registry: {
			find: modelOf,
			getAvailable: () => registry.getAvailable(),
			streamSimple: stream,
		} satisfies Pick<
			ExtensionContext["modelRegistry"],
			"find" | "getAvailable" | "streamSimple"
		>,
	});
	createWiring({
		env: { PI_CODING_AGENT_DIR: directory },
		gitStatus: async () => undefined,
	})(host.host);
	await host.fire("session_start", { reason: "startup" });
	await host.fire("agent_before_settle", { outcome: "completed" });

	return {
		requests: captured,
		control: async () => {
			const model = modelOf(PROVIDER, MODEL);
			if (model === undefined) throw new Error("no control model");
			await stream(
				model as never,
				{ messages: [{ role: "user", content: "probe", timestamp: 0 }] },
				{ sessionId: "control-session", cacheRetention: "short" },
			).result();
			const body = captured.at(-1)?.body ?? "{}";
			return JSON.parse(body) as Record<string, unknown>;
		},
	};
}

describe("the real opencode-go request", () => {
	it("carries the derived session header, no prompt cache and the reasoning level", async () => {
		const harness = await run("max");
		const [request] = harness.requests;

		expect(harness.requests).toHaveLength(1);
		expect(request?.url).toBe(ENDPOINT);
		expect(request?.headers["x-opencode-session"]).toBe("session-1-ram");
		expect(request?.headers["x-opencode-session"]).not.toBe("session-1");
		expect(request?.headers.authorization).toBe("Bearer test-key");

		const body = JSON.parse(request?.body ?? "{}") as Record<string, unknown>;
		expect(body.model).toBe(MODEL);
		expect(body.reasoning_effort).toBe("max");
		expect(body).not.toHaveProperty("prompt_cache_key");
		expect(request?.body).not.toContain("cache_control");
		expect(JSON.stringify(body.messages)).toContain("Do not call tools");
	});

	it("would carry a prompt cache key without cacheRetention none", async () => {
		const harness = await run("max");
		const control = await harness.control();

		// 对照组证明上面那条「没有 prompt_cache_key」不是模型本来就发不出来。
		expect(control.prompt_cache_key).toBe("control-session");
	});

	it("sends no reasoning_effort when summarizer.reasoning is unset", async () => {
		const harness = await run(undefined);
		const body = JSON.parse(harness.requests[0]?.body ?? "{}") as Record<
			string,
			unknown
		>;

		expect(body).not.toHaveProperty("reasoning_effort");
		expect(harness.requests[0]?.headers["x-opencode-session"]).toBe(
			"session-1-ram",
		);
	});
});
