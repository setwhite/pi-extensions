import type { ResolvedConfig, ToolId } from "../../config/index.ts";
import { BridgeError } from "../../protocol/index.ts";

type Settings = ResolvedConfig["tools"];
const string = { type: "string" } as const;
const flag = { type: "boolean" } as const;
const number = { type: "number" } as const;
const strings = { type: "array", items: string, minItems: 1 } as const;
const query = { anyOf: [string, strings] } as const;
const integer = { type: "integer", minimum: 1 } as const;
const fields = {
	open: string,
	go: string,
	init: string,
	tabs: flag,
	use: string,
	close: string,
	click: string,
	hover: string,
	drag: string,
	to: string,
	at: string,
	type: string,
	key: string,
	replace: flag,
	perChar: flag,
	scroll: number,
	dx: number,
	upload: strings,
	wait: string,
	eval: string,
	timeout: integer,
	optional: flag,
	read: query,
	text: query,
	offset: { ...integer, minimum: 0 },
	limit: integer,
	changes: flag,
	inspect: string,
	console: flag,
	network: query,
	since: flag,
	clear: flag,
	request: string,
	shot: { type: "string", enum: ["view", "full"] },
	cdp: string,
	params: { type: "object" },
} as const;

// Each row declares a verb, its permission and its only legal modifiers.
// "key" is a verb on its own, or part of a single type-and-submit gesture.
const commands = {
	open: ["chrome_tab"],
	tabs: ["chrome_tab"],
	use: ["chrome_tab"],
	close: ["chrome_tab"],
	go: ["chrome_act", "init"],
	click: ["chrome_act", "optional"],
	hover: ["chrome_act", "optional"],
	drag: ["chrome_act", "to"],
	type: ["chrome_act", "at", "key", "replace", "perChar"],
	key: ["chrome_act", "at"],
	scroll: ["chrome_act", "at", "dx"],
	upload: ["chrome_act", "at"],
	wait: ["chrome_act", "timeout"],
	eval: ["chrome_act", "timeout"],
	read: ["chrome_see", "limit"],
	text: ["chrome_see", "offset", "limit"],
	changes: ["chrome_see"],
	inspect: ["chrome_see"],
	console: ["chrome_see", "clear"],
	network: ["chrome_see", "since", "clear"],
	request: ["chrome_see"],
	shot: ["chrome_vision"],
	cdp: ["chrome_cdp", "params"],
} as const satisfies Record<
	string,
	readonly [ToolId, ...(keyof typeof fields)[]]
>;

type Value<T> = T extends { enum: readonly (infer E)[] }
	? E
	: T extends { type: "boolean" }
		? boolean
		: T extends { type: "integer" | "number" }
			? number
			: T extends { type: "array" }
				? string[]
				: T extends { type: "object" }
					? Record<string, unknown>
					: T extends { anyOf: unknown }
						? string | string[]
						: string;
type Fields = { [K in keyof typeof fields]: Value<(typeof fields)[K]> };
type Verb = keyof typeof commands;
export type Step = {
	[K in Verb]: { op: K; value: Fields[K] } & Partial<
		Pick<Fields, Extract<(typeof commands)[K][number], keyof Fields>>
	>;
}[Verb];
const MAX_STEPS = 50;
export const BATCH_MS = 120_000;

export function browserTool(settings: Settings) {
	const properties: Record<string, unknown> = {};
	for (const [name, [group, ...options]] of Object.entries(commands)) {
		if (!settings[group].enabled) continue;
		for (const key of [name, ...options])
			properties[key] = fields[key as keyof Fields];
	}
	const { chrome_act: act, chrome_see: see, chrome_tab: tab } = settings;
	const description = [
		"Batch ordered Chrome steps, one verb each. Stops on error; output ≤8k chars.",
		tab.enabled &&
			'open:new URL ("" blank); tabs:true; use/close:user-named ID or title.',
		act.enabled &&
			"go:URL in target. click/hover/at: @ref, label, css:selector or xy:x,y. drag needs to; scroll:dy. wait:text/css:/js:. timeout ms. optional skips missing labels. Follow new tabs.",
		see.enabled &&
			'Append read:"" for controls, read:keyword for controls+lines; text:"" body or text:keyword. Arrays match any. changes/console:true; network:filter (since:true last action).',
		act.enabled &&
			see.enabled &&
			'E.g. steps:[{type:"pi",at:"Search",key:"Enter"},{wait:"Results"},{read:"Price"}].',
		settings.chrome_cdp.enabled && "cdp:method + params.",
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
					items: { type: "object", properties, additionalProperties: false },
				},
			},
		},
	};
}

function invalid(message: string): never {
	throw new BridgeError("bad_args", message);
}
function record(x: unknown): x is Record<string, unknown> {
	return !!x && typeof x === "object" && !Array.isArray(x);
}
function nonblank(x: unknown): x is string {
	return typeof x === "string" && x.trim().length > 0;
}

// Pi validates shape, but callers can also invoke the runner directly. Check the
// entire plan before opening a tab, even if the bad argument is on the last step.
function check(key: keyof Fields, x: unknown) {
	const schema = fields[key];
	if ("anyOf" in schema) {
		if (
			typeof x === "string" ||
			(Array.isArray(x) && x.length > 0 && x.every(nonblank))
		)
			return;
	} else
		switch (schema.type) {
			case "string":
				if (
					"enum" in schema
						? schema.enum.some((v) => v === x)
						: nonblank(x) ||
							(typeof x === "string" &&
								(key === "type" ||
									(key === "open" && x === "") ||
									(key === "key" && x === " ")))
				)
					return;
				break;
			case "object":
				if (record(x)) return;
				break;
			case "array":
				if (Array.isArray(x) && x.length > 0 && x.every(nonblank)) return;
				break;
			case "integer":
				if (
					typeof x === "number" &&
					Number.isSafeInteger(x) &&
					x >= schema.minimum
				)
					return;
				break;
			case "number":
				if (Number.isFinite(x)) return;
				break;
			case "boolean":
				if (typeof x === "boolean") return;
				break;
		}
	invalid(`invalid ${key}`);
}

export function locator(value: string) {
	if (value.startsWith("@")) {
		if (!nonblank(value.slice(1))) invalid("empty ref");
		return { ref: value.slice(1) };
	}
	if (value.startsWith("css:")) {
		if (!nonblank(value.slice(4))) invalid("empty selector");
		return { selector: value.slice(4) };
	}
	if (value.startsWith("xy:")) {
		const parts = value.slice(3).split(",");
		if (
			parts.length !== 2 ||
			!parts.every((p) => nonblank(p) && Number.isFinite(Number(p)))
		)
			invalid("expected xy:x,y");
		return { x: Number(parts[0]), y: Number(parts[1]) };
	}
	return { label: value };
}

function parse(input: unknown, settings: Settings): Step {
	if (!record(input)) invalid("expected an object");
	const keys = Object.keys(input);
	const verbs = keys.filter(
		(k) =>
			Object.hasOwn(commands, k) &&
			!(k === "key" && Object.hasOwn(input, "type")),
	);
	if (verbs.length !== 1) invalid("expected one verb per step");
	const op = verbs[0] as Verb;
	const [group, ...options] = commands[op];
	if (!settings[group].enabled) invalid(`${op} is disabled`);
	const modifiers: Record<string, unknown> = {};
	for (const key of keys) {
		if (key !== op) {
			if (!options.some((k) => k === key))
				invalid(`${op} does not take ${key}`);
			modifiers[key] = input[key];
		}
		check(key as keyof Fields, input[key]);
	}
	const step = { op, value: input[op], ...modifiers } as Step;
	if (
		"timeout" in step &&
		step.timeout !== undefined &&
		step.timeout > BATCH_MS
	)
		invalid(`timeout exceeds ${BATCH_MS}ms batch`);
	switch (step.op) {
		case "open":
		case "go":
			if (step.op === "open" && step.value === "") break;
			if (!/^https?:\/\//i.test(step.value) || !URL.canParse(step.value))
				invalid("expected HTTP(S) URL");
			break;
		case "drag":
			if (!step.to) invalid("drag needs to");
			locator(step.to);
			locator(step.value);
			break;
		case "click":
		case "hover":
			locator(step.value);
			break;
		case "type":
		case "key":
			if (step.at) locator(step.at);
			break;
		case "scroll":
		case "upload":
		case "inspect": {
			const at = step.op === "inspect" ? step.value : step.at;
			if (at && "x" in locator(at)) invalid(`${step.op} needs an element`);
			break;
		}
		case "tabs":
		case "changes":
		case "console":
			if (!step.value) invalid(`${step.op} must be true`);
			break;
		case "wait":
			if (/^(css|js):\s*$/.test(step.value)) invalid("empty wait condition");
			break;
	}
	return step;
}
export function plan(input: unknown, settings: Settings): Step[] {
	if (
		!record(input) ||
		Object.keys(input).length !== 1 ||
		!Array.isArray(input.steps) ||
		!input.steps.length ||
		input.steps.length > MAX_STEPS
	)
		invalid(`expected 1..${MAX_STEPS} steps`);
	return Array.from(input.steps, (item, index) => {
		try {
			return parse(item, settings);
		} catch (error) {
			if (error instanceof BridgeError)
				invalid(`step ${index + 1}: ${error.message}`);
			throw error;
		}
	});
}
