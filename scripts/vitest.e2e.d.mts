export function liveE2eConfig(options: {
	testTimeout: number;
	hookTimeout?: number;
}): {
	include: string[];
	fileParallelism: boolean;
	testTimeout: number;
	hookTimeout?: number;
};
