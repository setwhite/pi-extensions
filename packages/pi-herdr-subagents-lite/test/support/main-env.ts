import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerMain } from "../../src/extension/main.ts";
import { createPiChild } from "../../src/extension/pi-child.ts";
import type { HerdrClient } from "../../src/herdr/index.ts";
import { testConfig } from "./config.ts";
import { fakeClient } from "./fake-client.ts";
import { type FakePi, fakePi } from "./fake-pi.ts";

export interface MainEnv extends Pick<FakePi, "commands" | "statuses" | "ctx"> {
	tools: Array<{ name: string }>;
	messages: Array<{ message: { content: string }; options: unknown }>;
	notifications: Array<{ message: string; type: string | undefined }>;
	fire(
		event:
			| "session_start"
			| "session_shutdown"
			| "agent_start"
			| "agent_settled"
			| "turn_end",
		payload: unknown,
	): Promise<unknown[]>;
	setSessionId(id: string): void;
	pending(): boolean;
	fake: ReturnType<typeof fakeClient>;
	root: string;
	runsDir: string;
	outboxFile: string;
}

/** 直接读新格式的 outbox 文件：断言落盘内容，不经过被测代码。 */
export function outboxEntries(
	file: string,
): Array<{ key: string; envelope: { id: string; status: string } }> {
	try {
		const dir = `${file}.d`;
		return readdirSync(dir)
			.filter((name) => name.endsWith(".json"))
			.map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")));
	} catch {
		return [];
	}
}

/** 主侧装配的唯一夹具：runs / sessions / outbox 都落在同一个临时 dataDir 下。 */
export function mainEnv(
	overrides: Parameters<typeof testConfig>[0] = {},
	deps: {
		inHerdr?: boolean;
		createClient?: () => HerdrClient | Promise<HerdrClient>;
		root?: string;
	} = {},
): MainEnv {
	const fake = fakeClient();
	// 传同一个 root 就是同一台机器上的下一个 pi 进程。
	const root = deps.root ?? mkdtempSync(join(tmpdir(), "pi-herdr-main-"));
	const harness = fakePi();
	const runsDir = join(root, "runs");
	const outboxFile = join(root, "outbox.json");
	const { start, pending } = registerMain(harness.pi, {
		config: testConfig(overrides),
		createClient: deps.createClient ?? (() => fake.client),
		child: createPiChild(),
		runsDir: () => runsDir,
		sessionsDir: () => join(root, "sessions"),
		fleetsDir: () => join(root, "fleets"),
		fleetFile: (id) => join(root, "fleets", id, "fleet.json"),
		outboxFile: () => outboxFile,
		inHerdr: deps.inHerdr ?? true,
	});
	harness.pi.on("session_start", start);
	return { ...harness, pending, fake, root, runsDir, outboxFile };
}
