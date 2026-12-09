import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createExtension } from "./extension/index.ts";
import { MARKDOWN_CACHE_LIMIT } from "./preview/index.ts";

export { MARKDOWN_CACHE_LIMIT };

export default function piAsk(pi: ExtensionAPI): void {
	createExtension(pi);
}
