import { defineConfig } from "vitest/config";
import { liveE2eConfig } from "../../scripts/vitest.e2e.mjs";

// Only paid, live-model scenarios belong here.
export default defineConfig({
	test: liveE2eConfig({ testTimeout: 240_000, hookTimeout: 240_000 }),
});
