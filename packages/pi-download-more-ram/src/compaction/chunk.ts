import type { Config } from "../config/index.ts";
import { groupTurns, type HistoryEntry } from "./plan.ts";

/** 一个按完整轮封存的确定性历史块：尾部追加新轮时不改变已封存块的边界与指纹。 */
export interface SealedChunk {
	firstEntryId: string;
	startIndex: number;
	endIndex: number;
	entryIds: readonly string[];
	tokens: number;
}

/**
 * 确定性按轮正向贪心封块：
 * 1. 只处理热区起点之前的完整轮，热区轮永不进入封存块；
 * 2. 当前块非空且加入下一轮将超 chunkMaxTokens 时，先封当前块再开新块；
 * 3. 累计满 phaseMinTokens 或单轮本身 >= chunkMaxTokens 立即封块；
 * 4. 末尾不足 phaseMinTokens 的零头轮留作未封存零头。
 */
export function partitionSealedChunks(
	entries: readonly HistoryEntry[],
	hotStart: number,
	config: Config,
): SealedChunk[] {
	const limit = Math.max(0, Math.min(hotStart, entries.length));
	if (limit === 0) return [];

	const minTokens = config.prewarm.phaseMinTokens;
	const maxTokens = config.summarizer.chunkMaxTokens;
	const eligible = groupTurns(entries).filter((turn) => turn.end <= limit);

	const chunks: SealedChunk[] = [];

	let startIndex: number | undefined;
	let endIndex = 0;
	let tokens = 0;

	const seal = (): void => {
		if (startIndex === undefined) return;
		const slice = entries.slice(startIndex, endIndex);
		const first = slice[0];
		if (first !== undefined) {
			chunks.push({
				firstEntryId: first.id,
				startIndex,
				endIndex,
				entryIds: slice.map((entry) => entry.id),
				tokens,
			});
		}
		startIndex = undefined;
		endIndex = 0;
		tokens = 0;
	};

	for (const turn of eligible) {
		if (startIndex !== undefined && tokens + turn.tokens > maxTokens) {
			seal();
		}
		if (startIndex === undefined) {
			startIndex = turn.start;
			endIndex = turn.end;
			tokens = turn.tokens;
		} else {
			endIndex = turn.end;
			tokens += turn.tokens;
		}
		if (tokens >= minTokens || tokens >= maxTokens) {
			seal();
		}
	}

	return chunks;
}
