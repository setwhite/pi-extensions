import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createExtension } from "./index.ts";

// Opt-in entry for existing prompts that still use chrome_* instead of browser.
export default function legacy(pi: ExtensionAPI): void {
	createExtension(pi, "legacy");
}
