import type { ResolvedConfig } from "../../config/index.ts";
import { MAX_STEPS, WAIT_USAGE } from "./steps.ts";

export function browserTool(tools: ResolvedConfig["tools"]) {
	const { chrome_act: act, chrome_see: see, chrome_tab: tab } = tools;
	const description = [
		"Batch Chrome steps [verb,...args]. All validated before execution; stop on error.",
		tab.enabled &&
			"open URL (new tab), tabs (* target, [active] in window), use/close user-named id or title.",
		tab.enabled &&
			act.enabled &&
			'Expect a new tab? Append ["tabs"] immediately after click/Enter to briefly wait for a unique child. Check * before reading.',
		act.enabled &&
			"go URL, click/hover target optional?, type target text key? replace? (true instead of key replaces without submitting), key chord target?, drag from to, scroll dy target?, upload paths[] target?, eval JS expression. Target: exact label, @ref, css:selector or xy:x,y.",
		act.enabled && WAIT_USAGE,
		see.enabled &&
			'["read"] controls + excerpt; ["read","label"] matching lines and controls/links, also those in a matching table/list row. ["text"] body; text filter? offset? limit? for content. changes, inspect target, console, network filter? sinceAction?, request id. ["network","api",true] lists matching URLs since the last action. For pending, reread network without repeating the action. Filter: substring or array of nonblank strings (any). Omit unused args; no {}.',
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
