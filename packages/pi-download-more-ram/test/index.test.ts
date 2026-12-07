import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import extension from "../src/index.ts";
import { fakeHost } from "./extension/fake-host.ts";

const temps: string[] = [];
const savedAgentDir = process.env.PI_CODING_AGENT_DIR;

async function tempAgentDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "pi-ram-entry-"));
	temps.push(dir);
	return dir;
}

afterEach(async () => {
	if (savedAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = savedAgentDir;
	for (const dir of temps.splice(0))
		await rm(dir, { recursive: true, force: true });
});

const WIRED = [
	"agent_before_settle",
	"session_before_compact",
	"session_before_fork",
	"session_before_switch",
	"session_shutdown",
	"session_start",
	"turn_end",
];

describe("entry", () => {
	it("loads the extension shell and wires every boundary it owns", async () => {
		const host = fakeHost();

		await extension(host.host);

		expect([...host.events].sort()).toEqual(WIRED);
		expect([...host.commands.keys()]).toEqual(["ram-status"]);
	});

	it("registers no tool and no prompt hook", async () => {
		const host = fakeHost();

		await extension(host.host);

		expect(host.tools).toEqual([]);
		expect(host.events).not.toContain("before_agent_start");
	});

	it("reads PI_CODING_AGENT_DIR so the config file sets the watermark", async () => {
		const dir = await tempAgentDir();
		await mkdir(join(dir, "pi-download-more-ram"), { recursive: true });
		await writeFile(
			join(dir, "pi-download-more-ram", "config.json"),
			JSON.stringify({ watermark: { tokens: 4096 } }),
			"utf8",
		);
		process.env.PI_CODING_AGENT_DIR = dir;
		const host = fakeHost({ usage: { tokens: 0, contextWindow: 100_000 } });
		await extension(host.host);

		await host.fire("session_start", { reason: "startup" });
		await host.runCommand("ram-status");

		expect(host.notifications.at(-1)?.message).toContain("4096");
	});
});
