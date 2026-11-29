import type { Config } from "../config/index.ts";
import type { HerdrClient } from "../herdr/index.ts";
import { registerChild } from "./child.ts";
import { registerMain } from "./main.ts";
import type { ExtensionRegistrar } from "./types.ts";

export type { AgentMessage, ExtensionRegistrar, SendOptions, SessionContext } from "./types.ts";

export interface ExtensionDeps {
  loadConfig(): Config;
  createClient(): HerdrClient;
  runsDir(): string;
  sessionsDir(): string;
  /** 进程级身份：0 是主代理，>=1 是子代理。 */
  depth: number;
  runDir: string | undefined;
  /** 只在 herdr pane 里为真：由入口判定，装配层与工具不再读 env。 */
  inHerdr: boolean;
}

export function createExtension(deps: ExtensionDeps): (pi: ExtensionRegistrar) => void {
  return (pi) => {
    if (deps.depth >= 1) {
      registerChild(pi, deps);
      return;
    }
    registerMain(pi, deps);
  };
}
