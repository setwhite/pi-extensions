/**
 * 组合根：只动态加载扩展壳。宿主类型、环境变量与 IO 都在 extension 里，
 * 所以这里没有 runtime import，也不读环境。
 */
export default async function extension(pi: unknown): Promise<void> {
	const { createDownloadMoreRamExtension } = await import(
		"./extension/index.ts"
	);
	createDownloadMoreRamExtension()(pi);
}
