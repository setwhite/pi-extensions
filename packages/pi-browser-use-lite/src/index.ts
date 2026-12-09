/**
 * pi-browser-use-lite — Pi 扩展入口。
 * 配置损坏或工具名非法时启动即抛错（fail fast，不静默退化成空扩展）。
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createExtension } from "./extension/index.ts";

export default function piBrowserUseLite(pi: ExtensionAPI): void {
	createExtension(pi);
}
