import { mkdtempSync } from "node:fs";
import { readdir, readFile, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeAtomic } from "../../src/run/child-result.ts";

function tempDir(): string {
	return mkdtempSync(join(tmpdir(), "pi-herdr-atomic-"));
}

function busy(code: string): NodeJS.ErrnoException {
	const error: NodeJS.ErrnoException = new Error(code);
	error.code = code;
	return error;
}

describe("writeAtomic", () => {
	it("gives concurrent writes their own temporary file", async () => {
		const dir = tempDir();
		const file = join(dir, "result.json");
		const temps: string[] = [];
		let chain: Promise<void> = Promise.resolve();
		const io = {
			rename: (from: string, to: string): Promise<void> => {
				temps.push(from);
				// rename 本身串行执行，只让「临时文件名必须唯一」成为唯一变量。
				const next = chain.then(() => rename(from, to));
				chain = next.catch(() => undefined);
				return next;
			},
			delay: async (): Promise<void> => undefined,
		};

		await Promise.all(
			Array.from({ length: 5 }, (_, index) =>
				writeAtomic(file, `body-${index}`, io),
			),
		);

		expect(new Set(temps).size).toBe(5);
		expect(await readFile(file, "utf8")).toMatch(/^body-[0-4]$/);
		expect(await readdir(dir)).toEqual(["result.json"]);
	});

	it("retries EPERM and EBUSY before renaming", async () => {
		const dir = tempDir();
		const file = join(dir, "result.json");
		const codes = ["EPERM", "EBUSY"];
		let attempts = 0;
		const io = {
			rename: async (from: string, to: string): Promise<void> => {
				attempts += 1;
				const code = codes[attempts - 1];
				if (code !== undefined) {
					throw busy(code);
				}
				await rename(from, to);
			},
			delay: async (): Promise<void> => undefined,
		};

		await writeAtomic(file, "ok", io);

		expect(attempts).toBe(3);
		expect(await readFile(file, "utf8")).toBe("ok");
		expect(await readdir(dir)).toEqual(["result.json"]);
	});

	it("stops retrying after a non-transient error and removes the temporary file", async () => {
		const dir = tempDir();
		const file = join(dir, "result.json");
		let attempts = 0;
		const io = {
			rename: async (): Promise<void> => {
				attempts += 1;
				throw busy("ENOENT");
			},
			delay: async (): Promise<void> => undefined,
		};

		await expect(writeAtomic(file, "nope", io)).rejects.toMatchObject({
			code: "ENOENT",
		});
		expect(attempts).toBe(1);
		expect(await readdir(dir)).toEqual([]);
	});
});
