import type { EntryRole, HistoryEntry } from "../../src/compaction/plan.ts";
import { type Config, DEFAULTS } from "../../src/config/index.ts";

export interface ConfigOverrides {
	watermark?: Partial<Config["watermark"]>;
	hotZone?: Partial<Config["hotZone"]>;
	prewarm?: Partial<Config["prewarm"]>;
	summarizer?: Partial<Config["summarizer"]>;
	guidance?: Partial<Config["guidance"]>;
}

/** 复制一份默认配置再覆盖指定分组：测试之间不共享可变常量。 */
export function configWith(overrides: ConfigOverrides = {}): Config {
	const config = structuredClone(DEFAULTS);
	config.watermark = { ...config.watermark, ...overrides.watermark };
	config.hotZone = { ...config.hotZone, ...overrides.hotZone };
	config.prewarm = { ...config.prewarm, ...overrides.prewarm };
	config.summarizer = { ...config.summarizer, ...overrides.summarizer };
	config.guidance = { ...config.guidance, ...overrides.guidance };
	return config;
}

/** 一条历史的构造规格；role 与轮次起点缺省按「助手回复」处理。 */
export interface EntrySpec {
	tokens: number;
	role?: EntryRole;
	turnStart?: boolean;
}

/** 按规格造一段历史，id 按位置生成，切点断言直接对得上。 */
export function history(specs: readonly EntrySpec[]): HistoryEntry[] {
	return specs.map((spec, index) => ({
		id: `e${index}`,
		role: spec.role ?? "assistant",
		tokens: spec.tokens,
		turnStart: spec.turnStart ?? false,
	}));
}

/** 每轮一条 100 token 的用户消息加一条 rest token 的助手回复。 */
export function turns(count: number, rest: number): EntrySpec[] {
	const specs: EntrySpec[] = [];
	for (let index = 0; index < count; index += 1) {
		specs.push(
			{ role: "user", tokens: 100, turnStart: true },
			{ role: "assistant", tokens: rest },
		);
	}
	return specs;
}
