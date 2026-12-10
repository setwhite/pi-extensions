import type { GuidanceFace } from "../config/index.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 父侧把已校验的 guidance.request_input 序列化进 PI_SUBAGENT_GUIDANCE。
 * 子侧不读配置文件，也不信环境：坏值或坏字段一律丢掉，回退内置文案。
 */
export function guidanceFromEnv(
	raw: string | undefined,
): GuidanceFace | undefined {
	if (raw === undefined || raw === "") {
		return undefined;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return undefined;
	}
	if (!isRecord(parsed)) {
		return undefined;
	}
	const face: GuidanceFace = {};
	for (const field of ["description", "promptSnippet"] as const) {
		const value = parsed[field];
		if (typeof value === "string") {
			face[field] = value;
		}
	}
	const rules = parsed.promptGuidelines;
	if (Array.isArray(rules) && rules.every((rule) => typeof rule === "string")) {
		face.promptGuidelines = rules;
	}
	return Object.keys(face).length === 0 ? undefined : face;
}
