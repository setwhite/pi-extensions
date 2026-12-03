/**
 * 静态 SSRF 守卫：发请求前做字面量判定（协议、主机名、字面量 IP）。
 * 不解析 DNS、不发任何请求；`http/` 也复用这里的回环判定做代理绕过。
 */

export type SsrfErrorType =
	| "invalid_url"
	| "blocked_protocol"
	| "blocked_host"
	| "blocked_ip";

/** 结构化 SSRF 错误；模型可见文案由 tools/ 组装。 */
export class SsrfError extends Error {
	readonly type: SsrfErrorType;
	readonly url: string;

	constructor(type: SsrfErrorType, url: string, reason: string) {
		super(`${reason}: ${url}`);
		this.name = "SsrfError";
		this.type = type;
		this.url = url;
	}
}

/**
 * 校验 URL 可安全抓取，返回解析结果；不合法时抛 `SsrfError`。
 * 仅放行 http/https，拒绝本机名、`.local` 与私有 / 回环 / link-local 字面量 IP。
 */
export function assertPublicUrl(input: string): URL {
	let url: URL;
	try {
		url = new URL(input);
	} catch {
		throw new SsrfError("invalid_url", input, "not a valid URL");
	}

	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new SsrfError(
			"blocked_protocol",
			input,
			`only http/https is allowed, got ${url.protocol}`,
		);
	}

	const host = normalizeHostname(url.hostname);
	if (host === "")
		throw new SsrfError("invalid_url", input, "missing host name");
	if (isLocalName(host))
		throw new SsrfError(
			"blocked_host",
			input,
			`blocked host (localhost or .local): ${host}`,
		);
	if (isBlockedIp(host))
		throw new SsrfError(
			"blocked_ip",
			input,
			`blocked private, loopback or link-local address: ${host}`,
		);

	return url;
}

// --- 主机名与 IP 判定 -------------------------------------------------------

function normalizeHostname(hostname: string): string {
	return hostname
		.replace(/^\[|\]$/g, "")
		.toLowerCase()
		.replace(/\.$/, "");
}

function isLocalName(host: string): boolean {
	return (
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host.endsWith(".local")
	);
}

function isBlockedIp(host: string): boolean {
	const v4 = parseIpv4(host);
	if (v4) return isBlockedIpv4(v4);

	const v6 = parseIpv6(host);
	if (!v6) return false;
	if (isAllZero(v6)) return true; // ::
	if (isAllZero(v6.slice(0, 15)) && v6[15] === 1) return true; // ::1
	if (isMappedIpv4(v6)) return isBlockedIpv4(v6.slice(12)); // ::ffff:a.b.c.d
	if (isTranslatedIpv4(v6)) return isBlockedIpv4(v6.slice(12)); // ::ffff:0:a.b.c.d
	const [first, second] = v6;
	// parseIpv6 只返回 16 字节；缺字节说明解析异常，按未命中处理
	if (first === undefined || second === undefined) return false;
	if ((first & 0xfe) === 0xfc) return true; // fc00::/7 唯一本地地址
	if (first === 0xfe && (second & 0xc0) === 0x80) return true; // fe80::/10 link-local
	if (first === 0xff) return true; // ff00::/8 组播：不是可抓取的单个主机
	return false;
}

function isBlockedIpv4(bytes: number[]): boolean {
	const [a, b] = bytes;
	// 四个字节都必填：缺字节无法判定，按未命中处理（与逐项比较 undefined 的结果一致）
	if (a === undefined || b === undefined) return false;
	return (
		a === 0 || // 0.0.0.0/8 未指定
		a === 127 || // 127.0.0.0/8 回环
		a === 10 || // 10.0.0.0/8
		(a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 CGNAT
		(a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12
		(a === 192 && b === 168) || // 192.168.0.0/16
		(a === 169 && b === 254) || // 169.254.0.0/16 link-local（含 169.254.169.254）
		a >= 224 // 224.0.0.0/4 组播与 240.0.0.0/4 保留/广播
	);
}

function parseIpv4(host: string): number[] | undefined {
	const parts = host.split(".");
	if (parts.length !== 4) return undefined;
	const bytes: number[] = [];
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return undefined;
		const value = Number(part);
		if (value > 255) return undefined;
		bytes.push(value);
	}
	return bytes;
}

/** 展开成 16 字节；非法 IPv6 返回 undefined。 */
function parseIpv6(host: string): number[] | undefined {
	if (!host.includes(":")) return undefined;
	const halves = host.split("::");
	// 合法的 IPv6 最多一个 "::"；多出来的按非法处理，别拿错位结果当有效地址
	if (halves.length > 2) return undefined;
	const [head, tail] = halves;
	// split 至少返回一个元素；head 缺失即非法输入
	if (head === undefined) return undefined;
	const headParts =
		tail === undefined
			? expandTrailing(head === "" ? [] : head.split(":"))
			: head === ""
				? []
				: head.split(":");
	const tailParts =
		tail === undefined || tail === "" ? [] : expandTrailing(tail.split(":"));
	const missing = 8 - headParts.length - tailParts.length;
	if (tail === undefined ? missing !== 0 : missing < 1) return undefined;

	const parts = [
		...headParts,
		...new Array<string>(missing).fill("0"),
		...tailParts,
	];
	const bytes: number[] = [];
	for (const part of parts) {
		if (!/^[0-9a-f]{1,4}$/.test(part)) return undefined;
		const value = Number.parseInt(part, 16);
		bytes.push(value >> 8, value & 0xff);
	}
	return bytes;
}

/** 末组写成 IPv4（如 ::ffff:127.0.0.1）时展开为两个 hextet。 */
function expandTrailing(parts: string[]): string[] {
	const last = parts[parts.length - 1];
	if (last === undefined || !last.includes(".")) return parts;
	const v4 = parseIpv4(last);
	if (!v4) return parts; // 交给后续正则报非法
	const [a, b, c, d] = v4;
	if (a === undefined || b === undefined || c === undefined || d === undefined)
		return parts;
	return [
		...parts.slice(0, -1),
		((a << 8) | b).toString(16),
		((c << 8) | d).toString(16),
	];
}

function isMappedIpv4(v6: number[]): boolean {
	return v6[10] === 0xff && v6[11] === 0xff && isAllZero(v6.slice(0, 10));
}

/** ::ffff:0:0:0/96（IPv4-translated，RFC 2765 已废弃）：前 80 位为 0，第 81–96 位为 ffff。 */
function isTranslatedIpv4(v6: number[]): boolean {
	return (
		isAllZero(v6.slice(0, 8)) &&
		v6[8] === 0xff &&
		v6[9] === 0xff &&
		v6[10] === 0x00 &&
		v6[11] === 0x00
	);
}

function isAllZero(bytes: number[]): boolean {
	return bytes.every((byte) => byte === 0);
}
