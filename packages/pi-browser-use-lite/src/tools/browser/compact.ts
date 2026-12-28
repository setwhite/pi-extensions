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
			'A new tab opened by click/Enter becomes the target. If it opens late, append ["tabs"] and check *.',
		act.enabled &&
			'go URL/back/forward/reload, click/hover target optional?, type target text key? replace? (["type","Name","Lin",true] replaces without submitting), key chord target?, drag from to, scroll dy target?, upload paths[] target?, eval JS expression. Target: exact label, @ref, css:selector or xy:x,y.',
		(act.enabled || tab.enabled) &&
			see.enabled &&
			"Reads after open/go/click/Enter already let the page settle; add wait only for a slower result.",
		act.enabled &&
			'On a dropdown, type picks the option by its label: ["type","City","Tokyo"]. dialog true/false/text answers an open confirm or prompt: [["click","Delete"],["dialog",true]]. Alerts are accepted and quoted.',
		act.enabled && WAIT_USAGE,
		see.enabled &&
			'["read"] controls + excerpt; ["read","label"] matching controls with link URLs, also by table/list row text. ["text"] main content incl. shadow DOM, headings with clickable @ref: use it, not eval, for lists, articles and comments; text filter? offset? limit? (characters) shows hits with nearby text. Blank lines separate blocks; proximity alone does not prove a match. Lazy sections: ["scroll",3000],["text"]. changes, inspect target, console, network filter? sinceAction?, request id. ["network","api",true] lists matching URLs since the last action, with bodies of failed ones. For pending, reread network without repeating the action. Filter: substring or array (any). Omit unused args; no {}.',
		see.enabled &&
			tab.enabled &&
			'For lookup, filter first: [["open",URL],["text",["term1","term2"]]].',
		see.enabled &&
			(tab.enabled || act.enabled) &&
			"A final open/go/use/wait previews the page. Stop when evidence is sufficient.",
		tools.chrome_vision.enabled &&
			"shot view/full: image; pixels in a view shot are xy coordinates.",
		tools.chrome_cdp.enabled && "cdp method params?.",
		act.enabled &&
			see.enabled &&
			'A final click/Enter returns changes and new text. Example: [["type","Search","pi","Enter"],["read","Price"]].',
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
