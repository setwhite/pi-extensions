import { isRaw } from "./reader.ts";
import type { Guidance, GuidanceFace } from "./types.ts";

const FACES = {
	subagent: ["description", "promptSnippet", "promptGuidelines", "spawnNote"],
	request_input: ["description", "promptSnippet", "promptGuidelines"],
} as const;

type Face = keyof typeof FACES;

/**
 * guidance 组按固定工具 id 分组，逐字段覆盖内置文案。
 * 空串表示清空文本，空数组表示清空规则；两者都是合法值，不回退。
 */
export function readGuidance(value: unknown, problems: string[]): Guidance {
	if (value === undefined) {
		return {};
	}
	if (!isRaw(value)) {
		problems.push("guidance: expected object");
		return {};
	}
	const guidance: Guidance = {};
	for (const key of Object.keys(value)) {
		if (!(key in FACES)) {
			problems.push(`guidance.${key}: unknown key`);
		}
	}
	for (const face of Object.keys(FACES) as Face[]) {
		const parsed = readFace(
			value[face],
			`guidance.${face}`,
			FACES[face],
			problems,
		);
		if (parsed !== undefined) {
			guidance[face] = parsed;
		}
	}
	return guidance;
}

function readFace<T extends readonly string[]>(
	value: unknown,
	path: string,
	known: T,
	problems: string[],
): (GuidanceFace & { spawnNote?: string }) | undefined {
	if (value === undefined) {
		return undefined;
	}
	if (!isRaw(value)) {
		problems.push(`${path}: expected object`);
		return undefined;
	}
	for (const key of Object.keys(value)) {
		if (!known.includes(key)) {
			problems.push(`${path}.${key}: unknown key`);
		}
	}
	const face: GuidanceFace & { spawnNote?: string } = {};
	const text = readText(value.description, `${path}.description`, problems);
	if (text !== undefined) {
		face.description = text;
	}
	const snippet = readText(
		value.promptSnippet,
		`${path}.promptSnippet`,
		problems,
	);
	if (snippet !== undefined) {
		face.promptSnippet = snippet;
	}
	const guidelines = readTexts(
		value.promptGuidelines,
		`${path}.promptGuidelines`,
		problems,
	);
	if (guidelines !== undefined) {
		face.promptGuidelines = guidelines;
	}
	const spawnNote = readText(value.spawnNote, `${path}.spawnNote`, problems);
	if (spawnNote !== undefined) {
		face.spawnNote = spawnNote;
	}
	return face;
}

function readText(
	value: unknown,
	path: string,
	problems: string[],
): string | undefined {
	if (value === undefined) {
		return undefined;
	}
	if (typeof value !== "string") {
		problems.push(`${path}: expected string`);
		return undefined;
	}
	return value;
}

function readTexts(
	value: unknown,
	path: string,
	problems: string[],
): string[] | undefined {
	if (value === undefined) {
		return undefined;
	}
	if (!Array.isArray(value)) {
		problems.push(`${path}: expected array`);
		return undefined;
	}
	const lines: string[] = [];
	for (const item of value) {
		if (typeof item !== "string") {
			problems.push(`${path}: expected string, got ${JSON.stringify(item)}`);
			continue;
		}
		lines.push(item);
	}
	return lines;
}
