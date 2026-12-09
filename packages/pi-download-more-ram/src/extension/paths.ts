import { agentDir, type Config, dataDir } from "../config/index.ts";
import type { WiringOptions } from "./types.ts";

export function pagesDir(config: Config, options: WiringOptions): string {
	return config.pages.dir === ""
		? dataDir(agentDir(options.env))
		: config.pages.dir;
}
