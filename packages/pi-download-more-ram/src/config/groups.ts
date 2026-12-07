/** 六组字段各自的合法键与校验。组的顺序就是报错顺序，与 settings.ts 的声明一致。 */

import type { Group } from "./fields.ts";
import type { Config } from "./settings.ts";

export function watermarkOf(
	group: Group,
	defaults: Config["watermark"],
): Config["watermark"] {
	group.unknownFields(defaults);
	return {
		tokens: group.integer("tokens", defaults.tokens, 1),
		smallWindowReserveTokens: group.integer(
			"smallWindowReserveTokens",
			defaults.smallWindowReserveTokens,
			0,
		),
	};
}

export function hotZoneOf(
	group: Group,
	defaults: Config["hotZone"],
): Config["hotZone"] {
	group.unknownFields(defaults);
	return {
		minTokens: group.integer("minTokens", defaults.minTokens, 0),
		minTurns: group.integer("minTurns", defaults.minTurns, 0),
		maxTokens: group.integer("maxTokens", defaults.maxTokens, 0),
		toolOutputOffloadTokens: group.integer(
			"toolOutputOffloadTokens",
			defaults.toolOutputOffloadTokens,
			0,
		),
	};
}

export function summarizerOf(
	group: Group,
	defaults: Config["summarizer"],
): Config["summarizer"] {
	group.unknownFields(defaults, ["reasoning"]);
	return {
		toolMode: group.mode("toolMode", defaults.toolMode),
		phaseMode: group.mode("phaseMode", defaults.phaseMode),
		models: group.models("models", defaults.models),
		reasoning: group.optionalText("reasoning"),
		retries: group.integer("retries", defaults.retries, 0),
		timeoutMs: group.integer("timeoutMs", defaults.timeoutMs, 1),
		cooldownMs: group.integer("cooldownMs", defaults.cooldownMs, 0),
		maxConsecutiveFailures: group.integer(
			"maxConsecutiveFailures",
			defaults.maxConsecutiveFailures,
			0,
		),
		chunkMaxTokens: group.integer("chunkMaxTokens", defaults.chunkMaxTokens, 1),
	};
}

export function prewarmOf(
	group: Group,
	defaults: Config["prewarm"],
): Config["prewarm"] {
	group.unknownFields(defaults);
	return {
		enabled: group.boolean("enabled", defaults.enabled),
		bigToolTokens: group.integer("bigToolTokens", defaults.bigToolTokens, 0),
		phaseMinTokens: group.integer("phaseMinTokens", defaults.phaseMinTokens, 0),
		maxConcurrency: group.integer("maxConcurrency", defaults.maxConcurrency, 1),
	};
}

export function storageOf(
	group: Group,
	defaults: Config["storage"],
): Config["storage"] {
	group.unknownFields(defaults);
	return {
		pageRetentionMs: group.integer(
			"pageRetentionMs",
			defaults.pageRetentionMs,
			0,
		),
	};
}

export function guidanceOf(
	group: Group,
	defaults: Config["guidance"],
): Config["guidance"] {
	group.unknownFields(defaults);
	return {
		archiveNotice: group.text("archiveNotice", defaults.archiveNotice),
		referenceTemplate: group.referenceTemplate(
			"referenceTemplate",
			defaults.referenceTemplate,
		),
		includeGitStatus: group.boolean(
			"includeGitStatus",
			defaults.includeGitStatus,
		),
	};
}
