import {
	DEFAULTS,
	LOG_LEVELS,
	PAGE_READ_MAX_BYTES,
	PAGE_READ_MAX_LINES,
} from "./defaults.ts";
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
	hotZone.unknown(["tokens"]);

	const tools = root.group("tools");
	tools.unknown([
		"enabled",
		"maxOutputTokens",
		"maxInputTokens",
		"excludeTools",
	]);

	const pages = root.group("pages");
	pages.unknown([
		"minTokens",
		"maxTokens",
		"maxBytes",
		"maxLines",
		"splitByUserTurn",
		"stripThinking",
		"dir",
		"retentionDays",
	]);

	const index = root.group("index");
	index.unknown([
		"recentUserTokens",
		"recentUserTotalTokens",
		"memoryTokens",
		"budgetTokens",
		"maxAnchorChars",
		"maxPointerChars",
	]);

	const prewarm = root.group("prewarm");
	prewarm.unknown(["waitMs"]);

	const compaction = root.group("compaction");
	compaction.unknown(["takeoverAuto", "takeoverManual", "reopenAutoOnManual"]);

	const prompt = root.group("prompt");
	prompt.unknown([
		"prewarm",
		"memory",
		"pagesHeader",
		"pointer",
		"pageHeading",
		"taskLine",
		"archived",
		"toolInputArchived",
	]);

	const ui = root.group("ui");
	ui.unknown(["notices"]);

	const log = root.group("log");
	log.unknown(["level"]);

	const minTokens = pages.integer("minTokens", DEFAULTS.pages.minTokens, 1);
	const maxTokens = pages.integer(
		"maxTokens",
		Math.max(DEFAULTS.pages.maxTokens, minTokens),
		minTokens,
	);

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
		},
		tools: {
			enabled: tools.boolean("enabled", DEFAULTS.tools.enabled),
			maxOutputTokens: tools.integer(
				"maxOutputTokens",
				DEFAULTS.tools.maxOutputTokens,
				1,
			),
			maxInputTokens: tools.integer(
				"maxInputTokens",
				DEFAULTS.tools.maxInputTokens,
				1,
			),
			excludeTools: tools.stringList(
				"excludeTools",
				DEFAULTS.tools.excludeTools,
			),
		},
		pages: {
			minTokens,
			maxTokens,
			maxBytes: pages.integer(
				"maxBytes",
				DEFAULTS.pages.maxBytes,
				1,
				PAGE_READ_MAX_BYTES,
			),
			maxLines: pages.integer(
				"maxLines",
				DEFAULTS.pages.maxLines,
				1,
				PAGE_READ_MAX_LINES,
			),
			splitByUserTurn: pages.boolean(
				"splitByUserTurn",
				DEFAULTS.pages.splitByUserTurn,
			),
			stripThinking: pages.boolean(
				"stripThinking",
				DEFAULTS.pages.stripThinking,
			),
			dir: checkedDir(pages.text("dir", DEFAULTS.pages.dir), faults),
			retentionDays: pages.integer(
				"retentionDays",
				DEFAULTS.pages.retentionDays,
				0,
			),
		},
		index: {
			recentUserTokens: index.integer(
				"recentUserTokens",
				DEFAULTS.index.recentUserTokens,
				0,
			),
			recentUserTotalTokens: index.integer(
				"recentUserTotalTokens",
				DEFAULTS.index.recentUserTotalTokens,
				0,
			),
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
			reopenAutoOnManual: compaction.boolean(
				"reopenAutoOnManual",
				DEFAULTS.compaction.reopenAutoOnManual,
			),
		},
		prompt: {
			prewarm: prompt.text("prewarm", DEFAULTS.prompt.prewarm),
			memory: prompt.text("memory", DEFAULTS.prompt.memory),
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
			toolInputArchived: prompt.template(
				"toolInputArchived",
				DEFAULTS.prompt.toolInputArchived,
				["{about}", "{path}"],
			),
		},
		ui: {
			notices: ui.boolean("notices", DEFAULTS.ui.notices),
		},
		log: {
			level: log.choice("level", LOG_LEVELS) ?? DEFAULTS.log.level,
		},
	};
}
