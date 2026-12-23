import { BlockList, isIP } from "node:net";

// This gate validates URL literals only. DNS resolution belongs to the host transport.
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

	if (url.username || url.password)
		throw new SsrfError(
			"invalid_url",
			url.origin,
			"URL credentials are not allowed",
		);
	const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
	if (host === "")
		throw new SsrfError("invalid_url", input, "missing host name");
	if (
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host.endsWith(".local")
	)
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

// WHATWG URL canonicalizes alternative numeric spellings. BlockList handles
// IPv4-mapped addresses too; add translated and NAT64 forms explicitly.
const blocked = new BlockList();
for (const [network, bits] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["224.0.0.0", 3],
] as const) {
	blocked.addSubnet(network, bits);
	for (const prefix of ["::ffff:0:", "64:ff9b::", "::"])
		blocked.addSubnet(prefix + network, 96 + bits, "ipv6");
}
blocked.addSubnet("fc00::", 7, "ipv6");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addSubnet("ff00::", 8, "ipv6");

function isBlockedIp(host: string): boolean {
	const family = isIP(host);
	return family !== 0 && blocked.check(host, family === 6 ? "ipv6" : "ipv4");
}
