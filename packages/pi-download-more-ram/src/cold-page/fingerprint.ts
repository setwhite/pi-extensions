/**
 * 内容指纹：内容以 UTF-8 编码后取 SHA-256 的前 16 位小写十六进制。
 * 用宿主自带的 WebCrypto，不引 node:crypto——依赖白名单只放行 fs/promises 与 path。
 */
export async function contentFingerprint(content: string): Promise<string> {
	const digest = await globalThis.crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(content),
	);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0"),
	)
		.join("")
		.slice(0, 16);
}
