import { defineConfig } from "vitest/config";
import { liveE2eConfig } from "../../scripts/vitest.e2e.mjs";

export default defineConfig({
	test: liveE2eConfig({ testTimeout: 60_000 }),
});
