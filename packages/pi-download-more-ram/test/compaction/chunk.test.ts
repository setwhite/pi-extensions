import { describe, expect, it } from "vitest";
import { contentFingerprint } from "../../src/cold-page/index.ts";
import {
	hotZoneStartIndex,
	partitionSealedChunks,
	type SealedChunk,
} from "../../src/compaction/index.ts";
import type { HistoryEntry } from "../../src/compaction/plan.ts";
import { configWith, history } from "./fixture.ts";

/** 按轮构造多条目历史：每轮由 user + tool + assistant 组成，便于验证绝不切碎单轮。 */
function multiEntryTurns(turnTokens: readonly number[]): HistoryEntry[] {
	const specs: {
		role: "user" | "tool" | "assistant";
		tokens: number;
		turnStart?: boolean;
	}[] = [];
	for (const total of turnTokens) {
		const user = Math.min(100, total);
		const rem = Math.max(0, total - user);
		const tool = Math.floor(rem / 2);
		const assistant = rem - tool;
		specs.push(
			{ role: "user", tokens: user, turnStart: true },
			{ role: "tool", tokens: tool },
			{ role: "assistant", tokens: assistant },
		);
	}
	return history(specs);
}

async function fingerprintOf(
	entries: readonly HistoryEntry[],
	chunk: SealedChunk,
): Promise<string> {
	const body = entries
		.slice(chunk.startIndex, chunk.endIndex)
		.map((entry) => `${entry.id}:${entry.role}:${entry.tokens}`)
		.join("\n");
	return contentFingerprint(body);
}

describe("hotZoneStartIndex", () => {
	it("returns 0 for empty history and aligns to a turn boundary otherwise", () => {
		const config = configWith({ hotZone: { minTokens: 16_000, minTurns: 2 } });
		expect(hotZoneStartIndex([], config.hotZone)).toBe(0);

		// 5 轮各 10,000 token：留最后 2 轮（20,000 >= 16,000），热区从第 3 轮首条（下标 9）开始。
		const entries = multiEntryTurns([10_000, 10_000, 10_000, 10_000, 10_000]);
		const start = hotZoneStartIndex(entries, config.hotZone);
		expect(start).toBe(9);
		expect(entries[start]?.turnStart).toBe(true);
	});
});

describe("partitionSealedChunks", () => {
	it("seals complete turns within [phaseMinTokens, chunkMaxTokens] and excludes the hot zone", () => {
		const config = configWith({
			hotZone: { minTokens: 16_000, minTurns: 2 },
			prewarm: { phaseMinTokens: 16_000 },
			summarizer: { chunkMaxTokens: 24_000 },
		});
		// 前 5 轮（每轮 6,000）+ 热区 2 轮（每轮 10,000）。
		// 前 3 轮 = 18,000 >= 16,000 封第 0 块；第 4、5 轮 = 12,000 < 16,000 作零头不封；热区 2 轮永不封。
		const entries = multiEntryTurns([
			6_000, 6_000, 6_000, 6_000, 6_000, 10_000, 10_000,
		]);
		const hotStart = hotZoneStartIndex(entries, config.hotZone);
		expect(hotStart).toBe(15);

		const chunks = partitionSealedChunks(entries, hotStart, config);

		expect(chunks).toHaveLength(1);
		const [first] = chunks;
		expect(first).toEqual({
			firstEntryId: "e0",
			startIndex: 0,
			endIndex: 9,
			entryIds: ["e0", "e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8"],
			tokens: 18_000,
		});
		expect(entries[first?.startIndex ?? -1]?.turnStart).toBe(true);
		expect(entries[first?.endIndex ?? -1]?.turnStart).toBe(true);
	});

	it("seals current non-empty chunk before starting a new chunk when next turn would exceed chunkMaxTokens", () => {
		const config = configWith({
			hotZone: { minTokens: 16_000, minTurns: 2 },
			prewarm: { phaseMinTokens: 16_000 },
			summarizer: { chunkMaxTokens: 24_000 },
		});
		// 轮 0: 10,000（未满 16K）
		// 轮 1: 18,000（10K + 18K = 28K > 24K -> 先封轮 0，再单独以轮 1 封一块 18K）
		// 轮 2..3: 热区
		const entries = multiEntryTurns([10_000, 18_000, 10_000, 10_000]);
		const hotStart = hotZoneStartIndex(entries, config.hotZone);

		const chunks = partitionSealedChunks(entries, hotStart, config);

		expect(chunks).toEqual([
			{
				firstEntryId: "e0",
				startIndex: 0,
				endIndex: 3,
				entryIds: ["e0", "e1", "e2"],
				tokens: 10_000,
			},
			{
				firstEntryId: "e3",
				startIndex: 3,
				endIndex: 6,
				entryIds: ["e3", "e4", "e5"],
				tokens: 18_000,
			},
		]);
	});

	it("seals an oversized single turn (>= chunkMaxTokens) as its own chunk without looping", () => {
		const config = configWith({
			hotZone: { minTokens: 16_000, minTurns: 2 },
			prewarm: { phaseMinTokens: 16_000 },
			summarizer: { chunkMaxTokens: 24_000 },
		});
		// 轮 0 超大 30K（首轮直接独立成块）；轮 1 正常 8K；轮 2 超大 26K（先封轮 1，再独立封轮 2）；轮 3..4 热区。
		const entries = multiEntryTurns([30_000, 8_000, 26_000, 10_000, 10_000]);
		const hotStart = hotZoneStartIndex(entries, config.hotZone);

		const chunks = partitionSealedChunks(entries, hotStart, config);

		expect(
			chunks.map((chunk) => ({
				firstEntryId: chunk.firstEntryId,
				startIndex: chunk.startIndex,
				endIndex: chunk.endIndex,
				tokens: chunk.tokens,
			})),
		).toEqual([
			{ firstEntryId: "e0", startIndex: 0, endIndex: 3, tokens: 30_000 },
			{ firstEntryId: "e3", startIndex: 3, endIndex: 6, tokens: 8_000 },
			{ firstEntryId: "e6", startIndex: 6, endIndex: 9, tokens: 26_000 },
		]);
	});

	it("seals an oversized single turn (>= chunkMaxTokens) even when phaseMinTokens > chunkMaxTokens", () => {
		const config = configWith({
			prewarm: { phaseMinTokens: 30_000 },
			summarizer: { chunkMaxTokens: 20_000 },
		});
		const entries: HistoryEntry[] = [
			{ id: "e0", role: "user", tokens: 25_000, turnStart: true },
			{ id: "e1", role: "user", tokens: 1_000, turnStart: true },
		];

		const chunks = partitionSealedChunks(entries, 1, config);

		expect(chunks).toEqual([
			{
				firstEntryId: "e0",
				startIndex: 0,
				endIndex: 1,
				entryIds: ["e0"],
				tokens: 25_000,
			},
		]);
	});

	it("returns no chunks when all pre-hot turns remain below phaseMinTokens", () => {
		const config = configWith({
			hotZone: { minTokens: 16_000, minTurns: 2 },
			prewarm: { phaseMinTokens: 16_000 },
			summarizer: { chunkMaxTokens: 24_000 },
		});
		const entries = multiEntryTurns([7_000, 8_000, 10_000, 10_000]);
		const hotStart = hotZoneStartIndex(entries, config.hotZone);

		expect(partitionSealedChunks(entries, hotStart, config)).toEqual([]);
	});

	it("excludes a turn if hotStart falls mid-turn", () => {
		const config = configWith({
			prewarm: { phaseMinTokens: 16_000 },
			summarizer: { chunkMaxTokens: 24_000 },
		});
		const entries = multiEntryTurns([18_000, 18_000]);
		// hotStart = 4 落在第 2 轮（[3, 6)）中间，第 2 轮不得进入封存块。
		const chunks = partitionSealedChunks(entries, 4, config);

		expect(chunks).toHaveLength(1);
		expect(chunks[0]?.endIndex).toBe(3);
	});

	it("preserves every prior sealed chunk boundary, entryIds and fingerprint when new turns are appended", async () => {
		const config = configWith({
			hotZone: { minTokens: 16_000, minTurns: 2 },
			prewarm: { phaseMinTokens: 16_000 },
			summarizer: { chunkMaxTokens: 24_000 },
		});

		const baseTurns = [9_000, 9_000, 7_000, 10_000, 10_000];
		const baseEntries = multiEntryTurns(baseTurns);
		const baseHotStart = hotZoneStartIndex(baseEntries, config.hotZone);
		const before = partitionSealedChunks(baseEntries, baseHotStart, config);
		expect(before).toHaveLength(1);
		const beforeFingerprints = await Promise.all(
			before.map((chunk) => fingerprintOf(baseEntries, chunk)),
		);

		// 尾部追加 3 轮，热区后移，原先零头（7K）与后续轮封出新块，但已有第 0 块零变化。
		const grownEntries = multiEntryTurns([...baseTurns, 10_000, 9_000, 10_000]);
		const grownHotStart = hotZoneStartIndex(grownEntries, config.hotZone);
		const after = partitionSealedChunks(grownEntries, grownHotStart, config);

		expect(after.length).toBeGreaterThan(before.length);
		expect(after.slice(0, before.length)).toEqual(before);
		const afterPrefixFingerprints = await Promise.all(
			after
				.slice(0, before.length)
				.map((chunk) => fingerprintOf(grownEntries, chunk)),
		);
		expect(afterPrefixFingerprints).toEqual(beforeFingerprints);
	});
});
