import { afterEach, expect, it, vi } from "vitest";
import type { Bridge } from "../../src/bridge/index.ts";
import {
	BridgeError,
	DEFAULT_COMMAND_TIMEOUT_MS,
} from "../../src/protocol/index.ts";
import { startBridge as openBridge } from "./start.ts";

const bridges: Bridge[] = [];

async function startBridge(holdMs?: number): Promise<Bridge> {
	const bridge = await openBridge({ holdMs });
	bridges.push(bridge);
	return bridge;
}

interface NextBody {
	type: "command" | "none";
	command?: {
		id: string;
		action: string;
		params?: Record<string, unknown>;
		remainingMs?: number;
	};
}

function next(bridge: Bridge): Promise<NextBody> {
	return fetch(`${bridge.url}/next`).then(
		(response) => response.json() as Promise<NextBody>,
	);
}

function postResult(bridge: Bridge, body: unknown): Promise<Response> {
	return fetch(`${bridge.url}/result`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

/** 断言这条命令被拒，并把拒绝原因取回来。 */
function catchError(promise: Promise<unknown>): Promise<BridgeError> {
	return promise.then(
		() => {
			throw new Error("expected the command to reject");
		},
		(error: unknown) => error as BridgeError,
	);
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

afterEach(async () => {
	vi.useRealTimers();
	for (const bridge of bridges.splice(0)) await bridge.stop();
});

it("AC2: 扩展从未轮询时，超时消息含 not polling", async () => {
	const bridge = await startBridge(10);
	const error = await catchError(
		bridge.send("tab.list", undefined, { timeoutMs: 50 }),
	);

	expect(error.message).toContain("not polling");
	expect(error.details.error.execution).toBe("not_executed");
});

it("AC3: 扩展轮询过但没取走命令时，超时消息含 did not pick up", async () => {
	const bridge = await startBridge(10);
	expect((await next(bridge)).type).toBe("none");

	vi.useFakeTimers();
	const error = catchError(
		bridge.send("tab.list", undefined, { timeoutMs: 50 }),
	);
	await vi.advanceTimersByTimeAsync(119_999);
	expect(bridge.status().queuedCommands).toBe(1);
	await vi.advanceTimersByTimeAsync(1);
	expect((await error).message).toContain("did not pick up");
});

it("AC4: 命令已投递但无结果时，超时消息含 never returned a result", async () => {
	const bridge = await startBridge(1_000);
	const poll = next(bridge);
	const rejection = catchError(
		bridge.send("tab.list", undefined, { timeoutMs: 80 }),
	);

	expect((await poll).command?.action).toBe("tab.list");
	expect((await rejection).message).toContain("never returned a result");
});

it("AC5: AbortSignal 触发时以 aborted 拒绝，且命令不再出现在 /next", async () => {
	const bridge = await startBridge(100);
	const controller = new AbortController();
	const pending = bridge.send("tab.list", undefined, {
		signal: controller.signal,
	});

	controller.abort();

	await expect(pending).rejects.toThrow("aborted");
	expect(await next(bridge)).toStrictEqual({ type: "none" });
});

it("AC6: 只有 bridge_unreachable 提示检查连接", async () => {
	const bridge = await startBridge(100);
	const timeout = await catchError(
		bridge.send("tab.list", undefined, { timeoutMs: 30 }),
	);

	expect(timeout.details.error.class).toBe("timeout");
	expect(timeout.details.error.hint).toBe("");

	await bridge.stop();
	const unreachable = await catchError(bridge.send("tab.list"));

	expect(unreachable.details.error.class).toBe("bridge_unreachable");
	expect(unreachable.details.error.hint).not.toBe("");
});

it("AC6: aborted 保留类别，避免提示盲目重试", async () => {
	const bridge = await startBridge(100);
	const controller = new AbortController();
	const pending = bridge.send("tab.list", undefined, {
		signal: controller.signal,
	});

	controller.abort();
	const error = await catchError(pending);

	expect(error.details.error.class).toBe("aborted");
	expect(error.details.error.hint).toBe("");
});

it("AC6: 扩展回传 ok 为 false 时原样抛出类别、原因与 hint", async () => {
	const bridge = await startBridge(1_000);
	const rejection = catchError(bridge.send("page.evaluate", { js: "boom" }));
	const { command } = await next(bridge);

	await postResult(bridge, {
		id: command?.id,
		ok: false,
		error: { class: "bad_args", message: "js is required" },
	});

	const error = await rejection;

	expect(error.details.error).toStrictEqual({
		class: "bad_args",
		message: "js is required",
		hint: "",
	});
});

it("AC6: 旧版扩展回字符串时原样抛出，交给前缀解析", async () => {
	const bridge = await startBridge(1_000);
	const rejection = catchError(bridge.send("page.evaluate", { js: "boom" }));
	const { command } = await next(bridge);

	// 升级期间版本号没变时，磁盘上还是旧扩展：它的信封是 `error: "<class>: …"`。
	await postResult(bridge, {
		id: command?.id,
		ok: false,
		error: "bad_args: js is required",
	});

	const error = await rejection;

	expect(error instanceof BridgeError).toBe(false);
	expect(error.message).toBe("bad_args: js is required");
});

it("AC6: 扩展给的类别认不出时归 page_error", async () => {
	const bridge = await startBridge(1_000);
	const rejection = catchError(bridge.send("page.evaluate", { js: "boom" }));
	const { command } = await next(bridge);

	// 原型链上的名字不算类别：JSON 里的 class 是字符串，不能因此查出个 hint。
	await postResult(bridge, {
		id: command?.id,
		ok: false,
		error: { class: "toString", message: "boom" },
	});

	expect((await rejection).details.error.class).toBe("page_error");
});

it("AC6: 扩展没给原因时给一句兜底，类别仍是 page_error", async () => {
	const bridge = await startBridge(1_000);
	const rejection = catchError(bridge.send("page.evaluate", { js: "boom" }));
	const { command } = await next(bridge);

	await postResult(bridge, { id: command?.id, ok: false });

	const error = await rejection;

	expect(error.details.error.class).toBe("page_error");
	expect(error.message).toBe("the extension sent no message");
});

it("排队不消耗执行预算，取走才启动超时", async () => {
	const bridge = await startBridge(5);
	await next(bridge);
	const rejection = catchError(
		bridge.send("tab.list", undefined, { timeoutMs: 80 }),
	);
	await sleep(120);
	const delivered = await next(bridge);
	expect(delivered.command?.remainingMs).toBe(80);
	expect((await rejection).details.error).toMatchObject({
		execution: "unknown",
		hint: expect.stringContaining("before retrying"),
	});
	expect((await rejection).message).toContain("never returned a result");
});

it("不传 timeoutMs 时按 30 秒超时，不跟着短超时走", async () => {
	expect(DEFAULT_COMMAND_TIMEOUT_MS).toBe(30_000);
	const bridge = await startBridge(10);

	const short = await catchError(
		bridge.send("tab.list", undefined, { timeoutMs: 50 }),
	);
	expect(short.details.error.class).toBe("timeout");

	let settled = false;
	const defaulted = bridge.send("page.snapshot");
	defaulted.then(
		() => (settled = true),
		() => (settled = true),
	);
	await sleep(300);

	expect(settled).toBe(false);
});
