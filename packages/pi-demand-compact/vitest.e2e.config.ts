import { defineConfig } from "vitest/config";

export default defineConfig({
	// fetch 契约和宿主回归逐文件串行，避免争抢资源。
	test: {
		include: ["test/e2e/**/*.test.ts"],
		fileParallelism: false,
		testTimeout: 240_000,
		hookTimeout: 240_000,
	},
});
