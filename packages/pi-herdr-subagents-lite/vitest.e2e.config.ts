import { defineConfig } from "vitest/config";
import { liveE2eConfig } from "../../scripts/vitest.e2e.mjs";

// 真 herdr + 真 pi 子进程：逐文件串行，缺前置条件直接报错。
export default defineConfig({
	test: liveE2eConfig({ testTimeout: 240_000, hookTimeout: 240_000 }),
});
