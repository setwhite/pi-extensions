import type { Fleet } from "../fleet/index.ts";
import { listText, statusText } from "../view/index.ts";
import type { ExtensionRegistrar, SessionContext } from "./types.ts";

const STATUS_KEY = "subagents";

/** 排队的子代理还没有 pane，人只能从这里看到它们。 */
export function registerPanel(
	pi: ExtensionRegistrar,
	current: () => Fleet | undefined,
): void {
	pi.registerCommand("subagents", {
		description: "list this session's subagents",
		handler: async (_args, ctx) => {
			ctx.ui.notify(listText((await current()?.inspect()) ?? []));
		},
	});
}

export function showStatus(ctx: SessionContext, fleet?: Fleet): void {
	ctx.ui.setStatus?.(STATUS_KEY, fleet && statusText(fleet.rows()));
}
