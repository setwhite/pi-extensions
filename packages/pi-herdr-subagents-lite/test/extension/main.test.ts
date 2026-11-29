import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { registerMain } from "../../src/extension/main.ts";
import type { HerdrClient } from "../../src/herdr/index.ts";
import { testConfig } from "../support/config.ts";
import { fakeClient } from "../support/fake-client.ts";
import { fakePi } from "../support/fake-pi.ts";

function setup(
  overrides: Parameters<typeof testConfig>[0] = {},
  deps: { inHerdr?: boolean; createClient?: () => HerdrClient } = {},
) {
  const fake = fakeClient();
  const runsDir = mkdtempSync(join(tmpdir(), "pi-herdr-main-"));
  const harness = fakePi();
  registerMain(harness.pi, {
    loadConfig: () => testConfig(overrides),
    createClient: deps.createClient ?? (() => fake.client),
    runsDir: () => runsDir,
    sessionsDir: () => mkdtempSync(join(tmpdir(), "pi-herdr-main-sessions-")),
    inHerdr: deps.inHerdr ?? true,
  });
  return { ...harness, fake, runsDir };
}

type Executable = {
  name: string;
  execute(id: string, params: unknown): Promise<{ isError: boolean; content: Array<{ text: string }> }>;
};

describe("main extension", () => {
  it("registers the control tool on session start", async () => {
    const { fire, tools } = setup();

    await fire("session_start", { type: "session_start", reason: "new" });

    expect(tools.map((tool) => tool.name)).toEqual(["subagent"]);
  });

  it("registers the tool without a client outside herdr", async () => {
    const createClient = vi.fn((): HerdrClient => {
      throw new Error("HERDR_SOCKET_PATH is not set; run pi inside a herdr pane");
    });
    const { fire, tools, notifications } = setup({}, { inHerdr: false, createClient });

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

    await expect(fire("session_shutdown", { type: "session_shutdown", reason: "quit" })).resolves.toBeUndefined();
    expect(notifications).toEqual([]);
  });

  it("registers nothing when disabled", async () => {
    const { fire, tools } = setup({ enabled: false });

    await fire("session_start", { type: "session_start", reason: "new" });

    expect(tools).toEqual([]);
  });

  it("closes child panes and the socket on quit", async () => {
    const { fire, tools, fake } = setup();
    await fire("session_start", { type: "session_start", reason: "new" });
    const tool = tools[0] as unknown as Executable;
    await tool.execute("call", { action: "spawn", id: "alpha", objective: "x" });

    await fire("session_shutdown", { type: "session_shutdown", reason: "quit" });

    expect(fake.closedPanes).toEqual(["w1:p1"]);
    expect(fake.calls).toContain("close");
  });

  it("leaves children alone when the reason is not configured", async () => {
    const { fire, tools, fake } = setup({ closeChildrenOn: ["quit"] });
    await fire("session_start", { type: "session_start", reason: "new" });
    const tool = tools[0] as unknown as Executable;
    await tool.execute("call", { action: "spawn", id: "alpha", objective: "x" });

    await fire("session_shutdown", { type: "session_shutdown", reason: "reload" });

    expect(fake.closedPanes).toEqual([]);
    expect(fake.calls).toContain("close");
  });
});
