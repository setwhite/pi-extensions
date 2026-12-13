import { DEFAULTS, LOG_LEVELS } from "./defaults.ts";
import { isHomePath } from "./paths.ts";
import { describe, isRecord, Reader } from "./reader.ts";
import type { Config, Fault } from "./types.ts";

function checkedDir(dir: string, faults: Fault[]): string {
	if (dir.startsWith("~") && !isHomePath(dir)) {
		faults.push({
			path: "pages.dir",
			message: 'only "~", "~/..." and "~\\..." expand the home directory',
		});
	}
	return dir;
}

export function buildConfig(input: unknown, faults: Fault[]): Config {
	if (!isRecord(input)) {
		faults.push({
			path: "<root>",
			message: `expected an object, got ${describe(input)}`,
		});
		return structuredClone(DEFAULTS);
	}

	const root = new Reader("", input, faults);
	root.unknown(Object.keys(DEFAULTS));

	const watermark = root.group("watermark");
	watermark.unknown(["tokens", "reserveTokens", "enabled"]);

	const hotZone = root.group("hotZone");
	hotZone.unknown(["tokens", "maxToolResultTokens"]);

	const pages = root.group("pages");
	pages.unknown(["minTokens", "maxBytes", "dir", "retentionDays"]);

	const index = root.group("index");
	index.unknown([
		"memoryTokens",
		"budgetTokens",
		"maxAnchorChars",
		"maxPointerChars",
	]);

	const prewarm = root.group("prewarm");
	prewarm.unknown(["retries", "backoffMs", "waitMs"]);

	const compaction = root.group("compaction");
	compaction.unknown(["takeoverAuto", "takeoverManual", "maxSkips"]);

	const prompt = root.group("prompt");
	prompt.unknown([
		"pagesHeader",
		"pointer",
		"pageHeading",
		"taskLine",
		"archived",
	]);

	const log = root.group("log");
	log.unknown(["level"]);

	return {
		watermark: {
			tokens: watermark.integer("tokens", DEFAULTS.watermark.tokens, 1),
			reserveTokens: watermark.integer(
				"reserveTokens",
				DEFAULTS.watermark.reserveTokens,
				0,
			),
			enabled: watermark.boolean("enabled", DEFAULTS.watermark.enabled),
		},
		hotZone: {
			tokens: hotZone.integer("tokens", DEFAULTS.hotZone.tokens, 1),
			maxToolResultTokens: hotZone.integer(
				"maxToolResultTokens",
				DEFAULTS.hotZone.maxToolResultTokens,
				1,
			),
		},
		pages: {
			minTokens: pages.integer("minTokens", DEFAULTS.pages.minTokens, 1),
			maxBytes: pages.integer("maxBytes", DEFAULTS.pages.maxBytes, 1),
			dir: checkedDir(pages.text("dir", DEFAULTS.pages.dir), faults),
			retentionDays: pages.integer(
				"retentionDays",
				DEFAULTS.pages.retentionDays,
				0,
			),
		},
		index: {
			memoryTokens: index.integer(
				"memoryTokens",
				DEFAULTS.index.memoryTokens,
				0,
			),
			budgetTokens: index.integer(
				"budgetTokens",
				DEFAULTS.index.budgetTokens,
				1,
			),
			maxAnchorChars: index.integer(
				"maxAnchorChars",
				DEFAULTS.index.maxAnchorChars,
				1,
			),
			maxPointerChars: index.integer(
				"maxPointerChars",
				DEFAULTS.index.maxPointerChars,
				1,
			),
		},
		prewarm: {
			retries: prewarm.integer("retries", DEFAULTS.prewarm.retries, 0),
			backoffMs: prewarm.integer("backoffMs", DEFAULTS.prewarm.backoffMs, 0),
			waitMs: prewarm.integer("waitMs", DEFAULTS.prewarm.waitMs, 0),
		},
		compaction: {
			takeoverAuto: compaction.boolean(
				"takeoverAuto",
				DEFAULTS.compaction.takeoverAuto,
			),
			takeoverManual: compaction.boolean(
				"takeoverManual",
				DEFAULTS.compaction.takeoverManual,
			),
			maxSkips: compaction.integer("maxSkips", DEFAULTS.compaction.maxSkips, 1),
		},
		prompt: {
			pagesHeader: prompt.text("pagesHeader", DEFAULTS.prompt.pagesHeader),
			pointer: prompt.template("pointer", DEFAULTS.prompt.pointer, [
				"{topic}",
				"{path}",
			]),
			pageHeading: prompt.template("pageHeading", DEFAULTS.prompt.pageHeading, [
				"{id}",
			]),
			taskLine: prompt.template("taskLine", DEFAULTS.prompt.taskLine, [
				"{task}",
			]),
			archived: prompt.template("archived", DEFAULTS.prompt.archived, [
				"{about}",
				"{path}",
			]),
		},
		log: {
			level: log.choice("level", LOG_LEVELS) ?? DEFAULTS.log.level,
		},
	};
}
