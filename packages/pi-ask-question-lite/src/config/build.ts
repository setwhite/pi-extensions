import {
	DEFAULTS,
	MAX_HEIGHT_RATIO,
	MIN_HEIGHT_RATIO,
	TOOL_NAME,
} from "./defaults.ts";
import { readKeys } from "./keys.ts";
import {
	checkKeys,
	describe,
	isRecord,
	readBoolean,
	readGroup,
	readInteger,
	readNumber,
	readString,
	readStringArray,
} from "./reader.ts";
import type { Config } from "./types.ts";

export function buildConfig(input: unknown, errors: string[]): Config {
	if (!isRecord(input)) {
		errors.push(`expected object, got ${describe(input)}`);
		return structuredClone(DEFAULTS);
	}
	checkKeys(input, "", ["tools", "limits", "ui", "keys", "guidance"], errors);

	const tools = readGroup(input.tools, "tools", errors);
	checkKeys(tools, "tools", ["ask"], errors);
	const ask = readGroup(tools.ask, "tools.ask", errors);
	checkKeys(ask, "tools.ask", ["name"], errors);
	const name =
		readString(ask.name, "tools.ask.name", errors) ?? DEFAULTS.tools.ask.name;
	if (!TOOL_NAME.test(name))
		errors.push(`tools.ask.name: expected a tool name, got "${name}"`);

	const limits = readGroup(input.limits, "limits", errors);
	checkKeys(limits, "limits", ["maxQuestions", "maxOptions"], errors);
	const maxQuestions =
		readInteger(limits.maxQuestions, "limits.maxQuestions", errors, {
			min: 1,
		}) ?? DEFAULTS.limits.maxQuestions;
	const maxOptions =
		readInteger(limits.maxOptions, "limits.maxOptions", errors, { min: 2 }) ??
		DEFAULTS.limits.maxOptions;

	const ui = readGroup(input.ui, "ui", errors);
	checkKeys(
		ui,
		"ui",
		["maxHeightRatio", "bell", "showHints", "preview"],
		errors,
	);
	const ratio = readNumber(ui.maxHeightRatio, "ui.maxHeightRatio", errors);
	const bell = readBoolean(ui.bell, "ui.bell", errors) ?? DEFAULTS.ui.bell;
	const showHints =
		readBoolean(ui.showHints, "ui.showHints", errors) ?? DEFAULTS.ui.showHints;
	const preview = readGroup(ui.preview, "ui.preview", errors);
	checkKeys(preview, "ui.preview", ["minSideBySideWidth"], errors);
	const minSideBySideWidth =
		readInteger(
			preview.minSideBySideWidth,
			"ui.preview.minSideBySideWidth",
			errors,
			{
				min: 20,
			},
		) ?? DEFAULTS.ui.preview.minSideBySideWidth;

	const keys = readGroup(input.keys, "keys", errors);
	checkKeys(keys, "keys", ["annotate", "submitEarly", "collapse"], errors);
	const resolvedKeys = readKeys(keys, errors);

	const guidance = readGroup(input.guidance, "guidance", errors);
	checkKeys(
		guidance,
		"guidance",
		["description", "promptSnippet", "promptGuidelines"],
		errors,
	);
	const description =
		readString(guidance.description, "guidance.description", errors) ??
		DEFAULTS.guidance.description;
	const promptSnippet =
		readString(guidance.promptSnippet, "guidance.promptSnippet", errors) ??
		DEFAULTS.guidance.promptSnippet;
	const promptGuidelines =
		readStringArray(
			guidance.promptGuidelines,
			"guidance.promptGuidelines",
			errors,
		) ?? DEFAULTS.guidance.promptGuidelines;

	return {
		tools: { ask: { name } },
		limits: { maxQuestions, maxOptions },
		ui: {
			maxHeightRatio: clampRatio(ratio ?? DEFAULTS.ui.maxHeightRatio),
			bell,
			showHints,
			preview: { minSideBySideWidth },
		},
		keys: resolvedKeys,
		guidance: { description, promptSnippet, promptGuidelines },
	};
}

/** 越界夹到区间，不报错：显示比例是口味问题，不是配置错误。 */
function clampRatio(value: number): number {
	return Math.min(MAX_HEIGHT_RATIO, Math.max(MIN_HEIGHT_RATIO, value));
}
