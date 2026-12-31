import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSource } from "../../src/source/index.ts";

const MINUTE = 60_000;
let dir: string;
let cachePath: string;

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-10T12:00:00Z") });
	dir = await mkdtemp(join(tmpdir(), "codex-reset-"));
	cachePath = join(dir, "cache.json");
});
afterEach(async () => {
	vi.useRealTimers();
	await rm(dir, { recursive: true, force: true });
});

/** 可改版本和响应的假来源，记录请求过的路径。 */
function server(events: unknown[] = []) {
	const state = {
		revision: "r1",
		recentRevision: undefined as string | undefined,
		body: { events } as Record<string, unknown>,
		fail: undefined as (() => Response) | undefined,
		calls: [] as string[],
	};
	const request = (async (url: string) => {
		const path = String(url).split("/").at(-1) ?? "";
		state.calls.push(path);
		if (state.fail) return state.fail();
		return Response.json(
			path === "status"
				? { revision: state.revision }
				: { revision: state.recentRevision ?? state.revision, ...state.body },
		);
	}) as typeof fetch;
	return { state, request };
}

function take(calls: string[]): string[] {
	return calls.splice(0);
}

it("十分钟内不重复联网；到期先问版本，变了才取正文", async () => {
	const { state, request } = server();
	const source = createSource({ cachePath, fetch: request });
	await source.refresh();
	expect(take(state.calls)).toEqual(["status", "recent"]);

	vi.advanceTimersByTime(9 * MINUTE);
	await source.refresh();
	expect(take(state.calls)).toEqual([]);

	vi.advanceTimersByTime(MINUTE);
	await source.refresh();
	expect(take(state.calls)).toEqual(["status"]);
	expect(source.saved?.checkedAt).toBe(Date.now());

	state.revision = "r2";
	vi.advanceTimersByTime(10 * MINUTE);
	await source.refresh();
	expect(take(state.calls)).toEqual(["status", "recent"]);
});

it("多个进程共用缓存", async () => {
	const { state, request } = server();
	await createSource({ cachePath, fetch: request }).refresh();
	take(state.calls);
	const other = createSource({ cachePath, fetch: request });
	await other.refresh();
	expect(state.calls).toEqual([]);
	expect(other.saved?.revision).toBe("r1");
	expect(await readdir(dir)).toEqual(["cache.json"]);
});

it("缓存损坏时重新获取", async () => {
	await writeFile(cachePath, '{"version":1,"saved":');
	const { state, request } = server();
	await createSource({ cachePath, fetch: request }).refresh();
	expect(state.calls).toEqual(["status", "recent"]);
});

it("取到 CDN 旧正文时，下次检查会再取", async () => {
	const { state, request } = server();
	state.revision = "r2";
	state.recentRevision = "r1";
	const source = createSource({ cachePath, fetch: request });
	await source.refresh();
	take(state.calls);
	state.recentRevision = undefined;
	vi.advanceTimersByTime(10 * MINUTE);
	await source.refresh();
	expect(take(state.calls)).toEqual(["status", "recent"]);
	expect(source.saved?.revision).toBe("r2");
});

it("主动查询跳过十分钟间隔，但一分钟内不重复", async () => {
	const { state, request } = server();
	const source = createSource({ cachePath, fetch: request });
	await source.refresh();
	take(state.calls);
	await source.refresh(true);
	expect(take(state.calls)).toEqual([]);
	vi.advanceTimersByTime(MINUTE);
	await source.refresh(true);
	expect(take(state.calls)).toEqual(["status"]);
});

it("限流时主动查询也等到 Retry-After，旧消息保留", async () => {
	const { state, request } = server();
	const source = createSource({ cachePath, fetch: request });
	await source.refresh();
	take(state.calls);
	state.fail = () =>
		new Response("", { status: 429, headers: { "retry-after": "1200" } });
	vi.advanceTimersByTime(10 * MINUTE);
	await source.refresh();
	expect(source.error).toBe("HTTP 429");
	expect(source.saved?.revision).toBe("r1");
	take(state.calls);

	state.fail = undefined;
	vi.advanceTimersByTime(19 * MINUTE);
	await source.refresh(true);
	expect(state.calls).toEqual([]);
	vi.advanceTimersByTime(MINUTE);
	await source.refresh();
	expect(take(state.calls)).toEqual(["status"]);
	expect(source.error).toBeUndefined();
});

it("断网一分钟后重试，来源报错则等十分钟", async () => {
	const { state, request } = server();
	const source = createSource({ cachePath, fetch: request });
	state.fail = () => {
		throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
	};
	await source.refresh();
	expect(source.error).toBe("ENOTFOUND");
	take(state.calls);

	state.fail = () => new Response("", { status: 503 });
	vi.advanceTimersByTime(MINUTE);
	await source.refresh();
	expect(take(state.calls)).toEqual(["status"]);
	vi.advanceTimersByTime(9 * MINUTE);
	await source.refresh();
	expect(state.calls).toEqual([]);
});

it("Codex 自己故障时照常读取；来源采集异常会标出来", async () => {
	const { state, request } = server();
	state.body = {
		events: [],
		outage: { postId: "1" },
		monitor: { status: "degraded" },
	};
	const source = createSource({ cachePath, fetch: request });
	await source.refresh();
	expect(source.error).toBeUndefined();
	expect(source.saved?.snapshot.healthy).toBe(false);
});

it("只认带时区的时间，取最新帖子，并清掉终端控制符", async () => {
	const { request } = server([
		{
			type: "direct_reset",
			createdAt: "2027-01-10T08:00:00",
			presentation: {
				phase: "received",
				receipt: {
					day: "2027-01-08",
					verifiedAt: "2027-01-10T08:00:00+08:00",
				},
			},
			posts: [
				{
					publishedAt: "2027-01-10T09:00:00+08:00",
					originalText: "new\n\u001b[31mpost\u202e",
					url: "https://x.com/a/status/2",
				},
				{ publishedAt: "2027-01-10T08:00:00+08:00", originalText: "old" },
			],
		},
		{ type: "other" },
	]);
	const source = createSource({ cachePath, fetch: request });
	await source.refresh();
	expect(source.saved?.snapshot.events).toHaveLength(1);
	expect(source.saved?.snapshot.events[0]).toMatchObject({
		createdAt: 0,
		receipt: { from: 0, through: 0, verifiedAt: 0 },
		post: { text: "new [31mpost", url: "https://x.com/a/status/2" },
	});
});

it("响应格式不对时报错，不写缓存", async () => {
	const { state, request } = server();
	state.body = { events: "none" };
	const source = createSource({ cachePath, fetch: request });
	await source.refresh();
	expect(source.error).toBe("Unexpected response");
	expect(await readdir(dir)).toEqual([]);
});
