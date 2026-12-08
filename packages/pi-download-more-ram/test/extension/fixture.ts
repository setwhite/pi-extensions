import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { type Config, DEFAULTS } from "../../src/config/index.ts";

export interface ConfigOverrides {
	watermark?: Partial<Config["watermark"]>;
	hotZone?: Partial<Config["hotZone"]>;
	summarizer?: Partial<Config["summarizer"]>;
	prewarm?: Partial<Config["prewarm"]>;
	storage?: Partial<Config["storage"]>;
	guidance?: Partial<Config["guidance"]>;
}

/** 复制一份默认配置再覆盖指定分组：用例之间不共享可变常量。 */
export function configWith(overrides: ConfigOverrides = {}): Config {
	const config = structuredClone(DEFAULTS);
	config.watermark = { ...config.watermark, ...overrides.watermark };
	config.hotZone = { ...config.hotZone, ...overrides.hotZone };
	config.summarizer = { ...config.summarizer, ...overrides.summarizer };
	config.prewarm = { ...config.prewarm, ...overrides.prewarm };
	config.storage = { ...config.storage, ...overrides.storage };
	config.guidance = { ...config.guidance, ...overrides.guidance };
	return config;
}

export interface MessageSpec {
	id: string;
	role: "user" | "assistant" | "tool";
	/** 期望的 token 估算值；正文按 4 字符 1 token 补齐。 */
	tokens: number;
	/** 指定正文，覆盖自动补齐（用来区分同 id 不同内容的两个分支）。 */
	text?: string;
}

/** 正文长度正好是 tokens * 4，估算函数因此给出精确的 tokens。 */
function bodyOf(spec: MessageSpec): string {
	const head = spec.text ?? `${spec.id} `;
	const filler = spec.tokens * 4 - head.length;
	return filler > 0 ? `${head}${"x".repeat(filler)}` : head;
}

function messageOf(spec: MessageSpec, text: string) {
	if (spec.role === "tool") {
		return {
			role: "toolResult",
			toolCallId: `call-${spec.id}`,
			toolName: "bash",
			content: [{ type: "text", text }],
			isError: false,
			timestamp: 0,
		};
	}
	return { role: spec.role, content: text, timestamp: 0 };
}

/** 一段真实的会话分支：message 条目按 id 串成 parentId 链。 */
export function branchOf(specs: readonly MessageSpec[]): SessionEntry[] {
	let parentId: string | null = null;
	return specs.map((spec) => {
		const entry = {
			type: "message",
			id: spec.id,
			parentId,
			timestamp: "2024-01-01T00:00:00.000Z",
			message: messageOf(spec, bodyOf(spec)),
		} as SessionEntry;
		parentId = spec.id;
		return entry;
	});
}

/** 一条已经落盘的压缩条目：模拟 pi 应用完上一次 draft 之后的分支开头。 */
export function compactionEntryOf(
	id: string,
	firstKeptEntryId: string,
	summary = "Archived session history.",
): SessionEntry {
	return {
		type: "compaction",
		id,
		parentId: null,
		timestamp: "2024-01-02T00:00:00.000Z",
		summary,
		firstKeptEntryId,
		tokensBefore: 0,
	} as SessionEntry;
}

/** 手动放行的闸门：把并发请求卡在指定时序上。 */
export function deferred(): { wait: Promise<void>; release(): void } {
	let release: () => void = () => undefined;
	const wait = new Promise<void>((resolve) => {
		release = () => resolve();
	});
	return { wait, release };
}

/** pages/<session>/ 下的文件路径，用来断言落盘与冷却期零落盘。 */
export async function pageFilesOf(agentDir: string): Promise<string[]> {
	const pages = join(agentDir, "pi-download-more-ram", "pages");
	const sessions = await readdir(pages).catch(() => [] as string[]);
	const found: string[] = [];
	for (const session of sessions) {
		const names = await readdir(join(pages, session)).catch(
			() => [] as string[],
		);
		found.push(...names.map((name) => join(pages, session, name)));
	}
	return found.sort();
}

export function tick(): Promise<void> {
	return new Promise((resolve) => setImmediate(resolve));
}

/** 等一个后台动作生效：fire-and-forget 的预热与真实落盘都在微任务之后。 */
export async function waitFor(
	check: () => boolean | Promise<boolean>,
	timeoutMs = 4000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!(await check())) {
		if (Date.now() > deadline) throw new Error("waitFor timed out");
		await tick();
	}
}
