export default {
	test: {
		include: ["test/e2e/**/*.test.ts"],
		fileParallelism: false,
		testTimeout: 120_000,
	},
};
