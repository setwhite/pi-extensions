import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { compareByName } from "./command/index.ts";
import { createExtension } from "./extension/index.ts";

export { compareByName };

export default function piTodo(pi: ExtensionAPI): void {
	createExtension(pi);
}
