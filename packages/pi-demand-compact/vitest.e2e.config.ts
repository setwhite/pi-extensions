import { defineConfig } from "vitest/config";

export default defineConfig({
	// Only paid, live-model scenarios belong here.
	test: {
		include: ["test/e2e/**/*.test.ts"],
		fileParallelism: false,
		testTimeout: 240_000,
		hookTimeout: 240_000,
	},
});
