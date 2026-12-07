import { describe, expect, it } from "vitest";
import { contentFingerprint } from "../../src/cold-page/fingerprint.ts";

/** 期望值取 SHA-256 标准测试向量的前 16 位十六进制，不在测试里重算。 */
describe("contentFingerprint", () => {
	it("takes the first 16 lowercase hex digits of the SHA-256 of the content", async () => {
		expect(await contentFingerprint("hello")).toBe("2cf24dba5fb0a30e");
	});

	it("fingerprints the empty content", async () => {
		expect(await contentFingerprint("")).toBe("e3b0c44298fc1c14");
	});

	it("hashes the UTF-8 bytes of non-ASCII content", async () => {
		expect(await contentFingerprint("冷页")).toBe("769b09ceef1a2d80");
	});

	it("is hex of a fixed width", async () => {
		expect(
			await contentFingerprint("The quick brown fox jumps over the lazy dog"),
		).toBe("d7a8fbb307d78094");
	});

	it("separates contents that differ by one byte", async () => {
		expect(
			await contentFingerprint("The quick brown fox jumps over the lazy dog."),
		).not.toBe("d7a8fbb307d78094");
	});
});
