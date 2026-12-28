import { DEFAULTS } from "./defaults.ts";
import { isHomePath } from "./paths.ts";
import { describe, isRecord, Reader } from "./reader.ts";
import type {
	Config,
	Fault,
	ModelWatermark,
	Raw,
	WatermarkThreshold,
} from "./types.ts";

const THRESHOLD_MESSAGE =
	"expected a positive integer token count or a percentage string from 1% to 100%";

function checkedDir(dir: string, faults: Fault[]): string {
	if (dir.startsWith("~") && !isHomePath(dir)) {
		faults.push({
			path: "archive.dir",
			message: 'only "~", "~/..." and "~\\..." expand the home directory',
		});
	}
	return dir;
}

function parseThreshold(
	value: unknown,
	path: string,
	fallback: WatermarkThreshold,
	faults: Fault[],
): WatermarkThreshold {
	if (value === undefined) return fallback;
	if (typeof value === "number") {
		if (Number.isInteger(value) && value > 0) return value;
		faults.push({ path, message: THRESHOLD_MESSAGE });
		return fallback;
	}
	if (typeof value === "string") {
		const text = value.trim();
		if (/^(?:[1-9]|[1-9][0-9]|100)%$/.test(text)) return text;
	}
	faults.push({ path, message: THRESHOLD_MESSAGE });
	return fallback;
}

function parseModels(
	value: unknown,
	faults: Fault[],
): Record<string, ModelWatermark> {
	const models: Record<string, ModelWatermark> = {};
	if (value === undefined) return models;
	if (!isRecord(value)) {
		faults.push({
			path: "watermark.models",
			message: `expected an object, got ${describe(value)}`,
		});
		return models;
	}
	for (const [key, item] of Object.entries(value)) {
		const base = `watermark.models.${key}`;
		if (key.trim() === "") {
			faults.push({ path: "watermark.models", message: "model key is empty" });
			continue;
		}
		if (!isRecord(item)) {
			faults.push({
				path: base,
				message: `expected an object, got ${describe(item)}`,
			});
			continue;
		}
		for (const field of Object.keys(item)) {
			if (field !== "threshold" && field !== "reserveTokens") {
				faults.push({ path: `${base}.${field}`, message: "unknown field" });
			}
		}
		const override: ModelWatermark = {};
		if (item.threshold !== undefined) {
			override.threshold = parseThreshold(
				item.threshold,
				`${base}.threshold`,
				0,
				faults,
			);
		}
		if (item.reserveTokens !== undefined) {
			if (
				typeof item.reserveTokens !== "number" ||
				!Number.isInteger(item.reserveTokens) ||
				item.reserveTokens < 0
			) {
				faults.push({
					path: `${base}.reserveTokens`,
					message: "expected a non-negative integer",
				});
			} else {
				override.reserveTokens = item.reserveTokens;
			}
		}
		models[key] = override;
	}
	return models;
}

function buildWatermark(
	raw: Raw,
	watermark: Reader,
	faults: Fault[],
): Config["watermark"] {
	const rawModels = isRecord(raw.watermark)
		? (raw.watermark as Raw).models
		: undefined;
	return {
		enabled: watermark.boolean("enabled", DEFAULTS.watermark.enabled),
		threshold: parseThreshold(
			watermark.rawValue("threshold"),
			"watermark.threshold",
			DEFAULTS.watermark.threshold,
			faults,
		),
		reserveTokens: watermark.integer(
			"reserveTokens",
			DEFAULTS.watermark.reserveTokens,
			0,
		),
		models: parseModels(rawModels, faults),
	};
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
	watermark.unknown(["enabled", "threshold", "reserveTokens", "models"]);

	const archive = root.group("archive");
	archive.unknown(["dir", "stripThinking", "retentionDays"]);

	const retain = root.group("retain");
	retain.unknown(["userTokens", "userTotalTokens"]);

	const compaction = root.group("compaction");
	compaction.unknown(["takeoverAuto", "takeoverCompact"]);

	const ui = root.group("ui");
	ui.unknown(["notices"]);

	return {
		watermark: buildWatermark(input, watermark, faults),
		archive: {
			dir: checkedDir(archive.text("dir", DEFAULTS.archive.dir), faults),
			stripThinking: archive.boolean(
				"stripThinking",
				DEFAULTS.archive.stripThinking,
			),
			retentionDays: archive.integer(
				"retentionDays",
				DEFAULTS.archive.retentionDays,
				0,
			),
		},
		retain: {
			userTokens: retain.integer("userTokens", DEFAULTS.retain.userTokens, 0),
			userTotalTokens: retain.integer(
				"userTotalTokens",
				DEFAULTS.retain.userTotalTokens,
				0,
			),
		},
		compaction: {
			takeoverAuto: compaction.boolean(
				"takeoverAuto",
				DEFAULTS.compaction.takeoverAuto,
			),
			takeoverCompact: compaction.boolean(
				"takeoverCompact",
				DEFAULTS.compaction.takeoverCompact,
			),
		},
		ui: {
			notices: ui.boolean("notices", DEFAULTS.ui.notices),
		},
	};
}
