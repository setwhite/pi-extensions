import { defineConfig } from "vitest/config";

export default defineConfig({
	// fake pi API 跑完整回合：逐文件串行，慢机也不抢。
	test: {
		include: ["test/e2e/**/*.test.ts"],
		fileParallelism: false,
		testTimeout: 240_000,
		hookTimeout: 240_000,
	},
});
