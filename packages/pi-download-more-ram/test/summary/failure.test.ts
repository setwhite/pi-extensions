import { describe, expect, it } from "vitest";
import { classifyFailure, reasonOf } from "../../src/summary/failure.ts";

/** 确定性错误：重跑只会再撞一次同样的墙。 */
const FATAL = [
	"OpenCode Go: 400 MissingSessionID",
	"401 unauthorized",
	"invalid api key",
	"403 forbidden",
	"404 model not found",
	"405 method not allowed",
	"409 conflict",
	"413 payload too large",
	"422 unprocessable entity",
];

/** 瞬时错误：换模型或再走一轮可能就好了。 */
const TRANSIENT = [
	"summary request to a timed out",
	"fetch failed: ECONNRESET",
	"408 request timeout",
	"429 rate limited",
	"500 internal server error",
	"502 bad gateway",
	"503 service unavailable",
	"socket hang up",
	"something nobody classified",
];

describe("classifyFailure", () => {
	for (const message of FATAL) {
		it(`treats "${message}" as fatal`, () => {
			expect(classifyFailure(new Error(message))).toBe("fatal");
		});
	}

	for (const message of TRANSIENT) {
		it(`treats "${message}" as transient`, () => {
			expect(classifyFailure(new Error(message))).toBe("transient");
		});
	}

	it("reads a thrown string the same way", () => {
		expect(classifyFailure("400 MissingSessionID")).toBe("fatal");
	});

	/** 文案里的三位数常常是毫秒或重试间隔，不能当状态码。 */
	const DURATIONS = [
		"429 rate limited, retry in 400 ms",
		"read ECONNRESET after 405 ms",
		"retry in 404ms",
	];

	for (const message of DURATIONS) {
		it(`does not read a duration in "${message}" as a status code`, () => {
			expect(classifyFailure(new Error(message))).toBe("transient");
		});
	}

	it("reads the status code next to an HTTP, status or code marker", () => {
		expect(classifyFailure(new Error("HTTP 403 from the gateway"))).toBe(
			"fatal",
		);
		expect(classifyFailure(new Error("OpenCode Go: status 404"))).toBe("fatal");
		expect(classifyFailure(new Error("provider code: 422"))).toBe("fatal");
		expect(classifyFailure(new Error("upstream status 503"))).toBe("transient");
	});

	it("takes the status from the error object before the text", () => {
		const fatal = Object.assign(new Error("request failed"), { status: 404 });
		const transient = Object.assign(new Error("slow down"), {
			statusCode: 429,
		});
		const badGateway = Object.assign(new Error("boom"), { status: 502 });

		expect(classifyFailure(fatal)).toBe("fatal");
		expect(classifyFailure(transient)).toBe("transient");
		expect(classifyFailure(badGateway)).toBe("transient");
	});

	it("ignores a status property that is not an HTTP status", () => {
		const weird = Object.assign(new Error("401 unauthorized"), {
			status: "unknown",
		});

		expect(classifyFailure(weird)).toBe("fatal");
	});
});

describe("reasonOf", () => {
	it("keeps an error message verbatim", () => {
		expect(reasonOf(new Error("provider said no"))).toBe("provider said no");
	});

	it("stringifies anything else", () => {
		expect(reasonOf("boom")).toBe("boom");
		expect(reasonOf(undefined)).toBe("undefined");
	});
});
