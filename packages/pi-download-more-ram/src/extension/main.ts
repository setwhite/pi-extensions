import { registerCommands } from "./commands.ts";
import { registerEvents } from "./events.ts";
import type { HostRegistrar } from "./host.ts";
import type { ExtensionOptions } from "./options.ts";
import type { Binding } from "./scope.ts";

/** 装配根：一个 pi 实例一份 binding，会话状态在每个 session_start 重建。 */
export function bindExtension(
	host: HostRegistrar,
	options: ExtensionOptions,
): Binding {
	const binding: Binding = {
		host,
		options,
		scope: undefined,
		generation: 0,
		configError: undefined,
	};
	registerEvents(host, binding);
	registerCommands(host, binding);
	return binding;
}
