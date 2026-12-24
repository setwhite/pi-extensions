import type { AddressInfo } from "node:net";

export interface ListenableServer {
	listen(port: number, host: string, onListening: () => void): unknown;
	address: () => AddressInfo | string | null;
	close(onClose?: (error?: Error) => void): unknown;
}

/** https://fetch.spec.whatwg.org/#block-bad-port：fetch 对这些端口直接报 bad port。 */
export const FETCH_BLOCKED_PORTS: ReadonlySet<number> = new Set([
	1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79,
	87, 95, 101, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139,
	143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540,
	548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049,
	3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679,
	6697, 10_080,
]);

const LISTEN_ATTEMPTS = 10;

/**
 * 绑定 127.0.0.1 临时端口并返回端口号。系统动态端口段可能与 fetch 的 bad port
 * 名单重叠（Windows 本机 1024–15000），抽到就关掉重抽，避免测试随机报 bad port。
 */
export async function listenFetchable(
	server: ListenableServer,
): Promise<number> {
	for (let attempt = 0; attempt < LISTEN_ATTEMPTS; attempt += 1) {
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();
		const port =
			typeof address === "object" && address !== null
				? address.port
				: Number(address);
		if (!FETCH_BLOCKED_PORTS.has(port)) return port;
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
	throw new Error(
		`连续 ${LISTEN_ATTEMPTS} 次抽到 fetch 拒发的端口，检查本机动态端口范围`,
	);
}
