import { defineConfig } from "vitest/config";
import { liveE2eConfig } from "../../scripts/vitest.e2e.mjs";

/**
 * 真浏览器冒烟。与 `pnpm test` 分开：不进 CI，也不在没开浏览器的机器上跑。
 */

export default defineConfig({
	test: liveE2eConfig({ testTimeout: 120_000, hookTimeout: 60_000 }),
});
