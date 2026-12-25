/** Vitest settings shared by all live E2E suites; packages only choose timeouts. */
export function liveE2eConfig({ testTimeout, hookTimeout }) {
	return {
		include: ["test/e2e/**/*.e2e.ts"],
		fileParallelism: false,
		testTimeout,
		...(hookTimeout === undefined ? {} : { hookTimeout }),
	};
}
