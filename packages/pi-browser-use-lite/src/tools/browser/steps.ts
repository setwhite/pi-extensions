import type { ResolvedConfig, ToolId } from "../../config/index.ts";
import { BridgeError } from "../../protocol/index.ts";

type Settings = ResolvedConfig["tools"];
const string = { type: "string" } as const;
const flag = { type: "boolean" } as const;
const number = { type: "number" } as const;
const strings = { type: "array", items: string, minItems: 1 } as const;
const query = { anyOf: [string, strings] } as const;
const answer = { anyOf: [flag, string] } as const;
const integer = { type: "integer", minimum: 1 } as const;
const fields = {
	open: string,
	go: string,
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
	dialog: answer,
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
	request: string,
	shot: { type: "string", enum: ["view", "full"] },
	cdp: string,
	params: { type: "object" },
} as const;

// Each row declares a verb, its permission and its only legal modifiers.
// "key" is a verb on its own, or part of a single type-and-submit gesture.
export const commands = {
	open: ["chrome_tab"],
	tabs: ["chrome_tab"],
	use: ["chrome_tab"],
	close: ["chrome_tab"],
	go: ["chrome_act"],
	click: ["chrome_act", "optional"],
	hover: ["chrome_act", "optional"],
	drag: ["chrome_act", "to"],
	type: ["chrome_act", "at", "key", "replace", "perChar"],
	key: ["chrome_act", "at"],
	scroll: ["chrome_act", "at", "dx"],
	upload: ["chrome_act", "at"],
	dialog: ["chrome_act"],
	wait: ["chrome_act", "timeout"],
	eval: ["chrome_act", "timeout"],
	read: ["chrome_see", "limit"],
	text: ["chrome_see", "offset", "limit"],
	changes: ["chrome_see"],
	inspect: ["chrome_see"],
	console: ["chrome_see"],
	network: ["chrome_see", "since"],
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
					: T extends typeof answer
						? boolean | string
						: T extends { anyOf: unknown }
							? string | string[]
							: string;
type Fields = { [K in keyof typeof fields]: Value<(typeof fields)[K]> };
type Verb = keyof typeof commands;
type RawStep = {
	[K in Verb]: { op: K; value: Fields[K] } & Partial<
		Pick<Fields, Extract<(typeof commands)[K][number], keyof Fields>>
	>;
}[Verb];
export type Step = ReturnType<typeof parse>;
export const MAX_STEPS = 50;
export const BATCH_MS = 120_000;
/** Longest wait for a page to settle. Endless animations must not eat the batch. */
export const IDLE_MS = 10_000;
export const WAIT_USAGE =
	'["wait","Results",5000] waits up to 5 s for that text on the target tab; also css:selector, js:expression. ["wait",3000] waits up to 3 s for the page to settle, not a fixed sleep.';

const BODY_TEXT =
	/^\s*document\.(body|documentElement)\.(innerText|textContent)(\.(slice|substring)\(0,\s*\d+\))?\s*;?\s*$/;

const FILTER_USAGE =
	'filter is a string or nonempty list of nonblank strings; use "" to omit the filter';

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
function check(op: Verb, key: keyof Fields, x: unknown) {
	const schema = fields[key];
	if (key === "dialog") {
		if (typeof x === "boolean" || typeof x === "string") return;
	} else if ("anyOf" in schema) {
		if (
			typeof x === "string" ||
			(Array.isArray(x) && x.length > 0 && x.every(nonblank))
		)
			return;
		invalid(`invalid ${key}: use ${usage(op)}; ${FILTER_USAGE}`);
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
	invalid(`invalid ${key}: use ${usage(op)}`);
}

export function locator(value: string) {
	if (value.startsWith("@")) {
		// Models paste the whole listed line. Refs never contain spaces.
		const [ref] = value.slice(1).split(/\s/, 1);
		if (!ref) invalid("empty ref");
		return { ref };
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

/** Moves through the history of the tab instead of opening an address. */
export function isTravel(value: string) {
	return value === "back" || value === "forward" || value === "reload";
}

const defaults: Partial<Record<Verb, string | boolean>> = {
	open: "",
	tabs: true,
	read: "",
	text: "",
	changes: true,
	console: true,
	network: "",
	shot: "view",
};

const valueNames: Partial<Record<Verb, string>> = {
	open: "url",
	go: 'url|"back"|"forward"|"reload"',
	dialog: "true|false|text",
	use: "tab",
	close: "tab",
	click: "target",
	hover: "target",
	drag: "target",
	inspect: "target",
	type: "text",
	scroll: "dy",
	upload: "paths",
	eval: "js",
	read: "filter",
	text: "filter",
	network: "filter",
	request: "id",
	shot: '"view"|"full"',
	cdp: "method",
};

// type takes the target first; its value is the second argument.
function positions(op: Verb): (keyof Fields)[] {
	const [, ...options] = commands[op];
	return op === "type" ? ["at", "type", ...options.slice(1)] : [op, ...options];
}

// One call shape per verb, derived from the same table that decodes it.
export function usage(op: Verb) {
	if (op === "wait") return WAIT_USAGE;
	const fallback = defaults[op];
	const required = op === "type" || op === "drag" ? 2 : 1;
	const args = positions(op).flatMap((key, index) => {
		if (key === op && typeof fallback === "boolean") return [];
		const name =
			key === op ? (valueNames[op] ?? key) : key === "at" ? "target" : key;
		return index < required && fallback === undefined ? name : `${name}?`;
	});
	return `[${[`"${op}"`, ...args].join(",")}]`;
}

/** Some models quote every argument. Accept what can only mean one thing. */
function unquote(key: keyof Fields, value: unknown) {
	if (typeof value !== "string") return value;
	const schema = fields[key];
	const type = "type" in schema ? schema.type : undefined;
	if (
		(type === "boolean" || key === "dialog") &&
		(value === "true" || value === "false")
	)
		return value === "true";
	if (type === "integer" && /^\d+$/.test(value)) return Number(value);
	if (type === "number" && /^-?\d+(\.\d+)?$/.test(value)) return Number(value);
	return value;
}

// Decode only the declared positions. Never spread caller objects into a step.
function parse(input: unknown, settings: Settings) {
	if (!Array.isArray(input) || typeof input[0] !== "string")
		invalid("expected [verb,...args]");
	// "back" on its own can only mean one thing.
	if (input.length === 1 && isTravel(input[0]))
		return parse(["go", input[0]], settings);
	if (!Object.hasOwn(commands, input[0]))
		invalid(
			`unknown verb "${input[0].slice(0, 40)}"; expected [verb,...args] with one of ${Object.keys(commands).join(" ")}`,
		);
	const op = input[0] as Verb;
	const [group] = commands[op];
	if (!settings[group].enabled) invalid(`${op} is disabled`);
	const args = input.slice(1);
	// Models use inspect without a target to look at the page.
	if (op === "inspect" && !args.length) return parse(["read"], settings);
	// Reading the body by script misses shadow DOM. text returns all of it.
	if (
		op === "eval" &&
		settings.chrome_see.enabled &&
		args.length === 1 &&
		BODY_TEXT.test(String(args[0]))
	)
		return parse(["text"], settings);
	// A bare number bounds a wait for the page itself. "3000" means the same,
	// other digits in quotes stay text.
	if (op === "wait" && args.length === 1 && /^\d{1,3}00$/.test(String(args[0])))
		args[0] = Number(args[0]);
	if (op === "wait" && typeof args[0] === "number") {
		if (args.length > 1) invalid(`expected ${usage(op)}`);
		check(op, "timeout", args[0]);
		return {
			op,
			kind: "idle",
			value: "page",
			timeout: Math.min(args[0], IDLE_MS),
		} as const;
	}
	if (
		(op === "use" || op === "close") &&
		Number.isSafeInteger(args[0]) &&
		args[0] >= 0
	)
		args[0] = String(args[0]);
	// A boolean after the text requests replacement without a submit key.
	if (op === "type") {
		if (/^(replace(:true)?|true)$/.test(String(args[2]))) args[2] = true;
		if (args[2] === "false") args[2] = false;
		if (typeof args[2] === "boolean") args.splice(2, 0, "");
	}
	// Every other verb takes its target first. A chord never looks like one.
	if (
		op === "key" &&
		args.length === 2 &&
		/^(@.|css:|xy:)/.test(String(args[0]))
	)
		args.reverse();
	// A lone boolean is the since flag.
	if (op === "network" && typeof args[0] === "boolean") args.unshift("");
	const fallback = defaults[op];
	if (typeof fallback === "boolean") args.unshift(fallback);
	else if (!args.length && fallback !== undefined) args.push(fallback);
	const keys = positions(op);
	if (args.length > keys.length || args.length < (op === "type" ? 2 : 1))
		invalid(`expected ${usage(op)}`);
	const decoded: Record<string, unknown> = { op };
	for (const [i, key] of keys.entries()) {
		if (i >= args.length) break;
		let value = args[i];
		// null means "not given" in any optional position.
		if (
			(value === null || value === "null") &&
			(key !== op || typeof fallback === "string")
		) {
			if (key !== op && !(op === "type" && key === "at")) continue;
			if (key === op) value = fallback;
		}
		if (op === "type" && key === "key" && value === "") continue;
		value = unquote(key, value);
		check(op, key, value);
		decoded[key === op ? "value" : key] = value;
	}
	const step = decoded as RawStep;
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
			if (step.op === "go" && isTravel(step.value)) break;
			if (!/^https?:\/\//i.test(step.value) || !URL.canParse(step.value))
				invalid("expected HTTP(S) URL");
			break;
		case "drag":
			if (!step.to) invalid(`expected ${usage(op)}`);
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
		case "wait": {
			const prefix = /^(css|js):/.exec(step.value);
			if (!prefix) return { ...step, kind: "text" } as const;
			const value = step.value.slice(prefix[0].length);
			if (!nonblank(value)) invalid(`empty wait condition: ${WAIT_USAGE}`);
			const kind = prefix[1] === "css" ? "selector" : "expression";
			return { ...step, kind, value } as const;
		}
	}
	return step;
}
export function plan(input: unknown, settings: Settings): Step[] {
	function reject(message: string): never {
		throw new BridgeError(
			"bad_args",
			`${message.replace(/\.$/, "")}. No steps ran; fix and resend the whole batch.`,
			"not_executed",
		);
	}
	if (
		!record(input) ||
		Object.keys(input).length !== 1 ||
		!Array.isArray(input.steps) ||
		!input.steps.length ||
		input.steps.length > MAX_STEPS
	)
		reject(`expected 1..${MAX_STEPS} steps`);
	return Array.from(input.steps, (item, index) => {
		try {
			return parse(item, settings);
		} catch (error) {
			if (error instanceof BridgeError)
				reject(`step ${index + 1}: ${error.message}`);
			throw error;
		}
	});
}
