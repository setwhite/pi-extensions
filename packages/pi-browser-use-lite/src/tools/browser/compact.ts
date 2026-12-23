import type { ResolvedConfig } from "../../config/index.ts";
import { MAX_STEPS } from "./steps.ts";

export function browserTool(tools: ResolvedConfig["tools"]) {
	const { chrome_act: act, chrome_see: see, chrome_tab: tab } = tools;
	const description = [
		"Batch Chrome steps [verb,...args]. All validated before execution; stop on error.",
		tab.enabled &&
			"open URL (new tab), tabs, use/close user-named id or title.",
		act.enabled &&
			"go URL, click/hover target optional?, type target text key? replace? (true instead of key replaces without submitting), key chord target?, drag from to, scroll dy target?, upload paths[] target?, wait text/css:/js: timeoutMs? (not sleep), eval JS expression. Target: exact label, @ref, css:selector or xy:x,y.",
		see.enabled &&
			'["read"] controls + excerpt; ["read","label"] matching controls/links and lines. ["text"] body; text filter? offset? limit? for content. changes, inspect target, console, network filter? sinceAction?, request id. Filter: substring or array of nonblank strings (any). Omit unused args; no {}.',
		see.enabled &&
			tab.enabled &&
			'For lookup, filter first: [["open",URL],["text",["term1","term2"]]].',
		see.enabled &&
			(tab.enabled || act.enabled) &&
			"Final navigation previews the page. Stop when evidence is sufficient.",
		tools.chrome_vision.enabled && "shot view/full.",
		tools.chrome_cdp.enabled && "cdp method params?.",
		act.enabled &&
			see.enabled &&
			'Click/Enter return changes. Example: [["type","Search","pi","Enter"],["read","Price"]].',
	]
		.filter(Boolean)
		.join(" ");
	return {
		name: "browser",
		label: "Browser",
		description,
		parameters: {
			type: "object",
			required: ["steps"],
			additionalProperties: false,
			properties: {
				steps: {
					type: "array",
					minItems: 1,
					maxItems: MAX_STEPS,
					items: { type: "array", minItems: 1, items: {} },
				},
			},
		},
	};
}
