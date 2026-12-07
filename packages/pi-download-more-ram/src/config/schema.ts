/** 严格解析加一次报全：整份文件读完再列错误，每条带字段路径，顺序与 settings.ts 的分组一致。 */

import { type Fault, Group, isRaw } from "./fields.ts";
import {
	guidanceOf,
	hotZoneOf,
	prewarmOf,
	storageOf,
	summarizerOf,
	watermarkOf,
} from "./groups.ts";
import { type Config, DEFAULTS } from "./settings.ts";
import { parseStrictJson } from "./strict-json.ts";

export function parseConfig(source: string, file: string): Config {
	const parsed = parseStrictJson(source);
	if (!parsed.ok) {
		throw invalidConfig(file, [{ path: "<root>", message: parsed.error }]);
	}
	if (!isRaw(parsed.value)) {
		throw invalidConfig(file, [
			{ path: "<root>", message: "expected a JSON object" },
		]);
	}

	const faults: Fault[] = parsed.duplicateKeys.map((path) => ({
		path,
		message: "duplicate field",
	}));
	const root = new Group("", parsed.value, faults);
	root.unknownFields(DEFAULTS);

	const config: Config = {
		watermark: watermarkOf(root.child("watermark"), DEFAULTS.watermark),
		hotZone: hotZoneOf(root.child("hotZone"), DEFAULTS.hotZone),
		summarizer: summarizerOf(root.child("summarizer"), DEFAULTS.summarizer),
		prewarm: prewarmOf(root.child("prewarm"), DEFAULTS.prewarm),
		storage: storageOf(root.child("storage"), DEFAULTS.storage),
		guidance: guidanceOf(root.child("guidance"), DEFAULTS.guidance),
	};
	if (faults.length > 0) throw invalidConfig(file, faults);
	return config;
}

function invalidConfig(file: string, faults: readonly Fault[]): Error {
	const lines = faults.map((fault) => `  ${fault.path}: ${fault.message}`);
	return new Error(`invalid config ${file}:\n${lines.join("\n")}`);
}
