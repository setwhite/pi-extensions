import { defineConfig } from "vitest/config";
import { liveE2eConfig } from "../../scripts/vitest.e2e.mjs";

// 真实模型场景：不进 pnpm test 与 CI，需要 Pi 登录与额度。
export default defineConfig({
	test: liveE2eConfig({ testTimeout: 120_000 }),
});
