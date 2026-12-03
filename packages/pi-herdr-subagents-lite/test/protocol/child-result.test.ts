import { mkdtempSync } from "node:fs";
import { readdir, readFile, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	clearChildQuestions,
	outputPath,
	readChildResult,
	resultPath,
	writeChildResult,
} from "../../src/protocol/index.ts";

function tempDir(): string {
	return mkdtempSync(join(tmpdir(), "pi-herdr-result-"));
}

describe("child result file", () => {
	it("bumps the sequence on every write", async () => {
		const dir = tempDir();

		expect(await writeChildResult(dir, { state: "turn_end", text: "a" })).toBe(
			1,
		);
		expect(
			await writeChildResult(dir, {
				state: "needs_input",
				questions: [{ question: "q" }],
			}),
		).toBe(2);

		expect(await readChildResult(dir)).toMatchObject({
			seq: 2,
			state: "needs_input",
			questions: [{ question: "q" }],
		});
	});

	it("keeps needs_input across the follow-up turns the tool result triggers", async () => {
		const dir = tempDir();
		const questions = [
			{ question: "which branch?", options: ["main", "next"] },
		];

		await writeChildResult(dir, { state: "needs_input", questions });
		await writeChildResult(dir, { state: "turn_end", text: "Ending turn." });
		await writeChildResult(dir, {
			state: "turn_end",
			text: "Ending turn again.",
		});

		expect(await readChildResult(dir)).toMatchObject({
			seq: 3,
			state: "needs_input",
			questions,
			text: "Ending turn again.",
		});
	});

	it("writes turn_end again after the parent answers", async () => {
		const dir = tempDir();

		await writeChildResult(dir, {
			state: "needs_input",
			questions: [{ question: "q" }],
		});
		await clearChildQuestions(dir);
		await writeChildResult(dir, { state: "turn_end", text: "done" });

		expect(await readChildResult(dir)).toMatchObject({
			seq: 2,
			state: "turn_end",
			text: "done",
		});
	});

	it("writes one output file per non-empty turn, short or long", async () => {
		const dir = tempDir();

		await writeChildResult(dir, { state: "turn_end", text: "short" });
		await writeChildResult(dir, {
			state: "turn_end",
			text: "y".repeat(50),
		});

		expect(await readFile(outputPath(dir, 1), "utf8")).toBe("short");
		expect(await readFile(outputPath(dir, 2), "utf8")).toBe("y".repeat(50));
		expect(await readChildResult(dir)).toMatchObject({
			seq: 2,
			output: outputPath(dir, 2),
		});
	});

	it("does not write an output file for an empty reply", async () => {
		const dir = tempDir();

		await writeChildResult(dir, { state: "turn_end", text: "   " });

		expect((await readdir(dir)).sort()).toEqual(["result.json"]);
		expect(await readChildResult(dir)).toMatchObject({ seq: 1 });
		expect((await readChildResult(dir))?.output).toBeUndefined();
	});

	it("writes the output through the same atomic rename", async () => {
		const dir = tempDir();
		const renamed: string[] = [];
		const io = {
			rename: async (from: string, to: string): Promise<void> => {
				renamed.push(to);
				await rename(from, to);
			},
			delay: async (): Promise<void> => undefined,
		};

		await writeChildResult(dir, {
			state: "turn_end",
			text: "z".repeat(50),
			io,
		});

		expect(renamed).toContain(outputPath(dir, 1));
		expect(await readFile(outputPath(dir, 1), "utf8")).toBe("z".repeat(50));
	});

	it("records a structured error instead of an empty done", async () => {
		const dir = tempDir();

		await writeChildResult(dir, {
			state: "error",
			errorKind: "rate_limited",
			errorMessage: "429 Too Many Requests",
		});

		expect(await readChildResult(dir)).toMatchObject({
			seq: 1,
			state: "error",
			errorKind: "rate_limited",
			errorMessage: "429 Too Many Requests",
		});
	});

	it("leaves no temporary file behind", async () => {
		const dir = tempDir();
		await writeChildResult(dir, { state: "turn_end", text: "a" });

		expect((await readdir(dir)).sort()).toEqual(["output-1.md", "result.json"]);
		expect(await readFile(resultPath(dir), "utf8")).toContain('"seq":1');
	});

	it("reports a missing result as undefined", async () => {
		expect(await readChildResult(tempDir())).toBeUndefined();
	});
});
