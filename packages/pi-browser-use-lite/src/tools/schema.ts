import { type TSchema, Type } from "typebox";

export const SEE_MODES = ["refs", "text", "changes"] as const;
export const WAIT_KINDS = ["selector", "expression", "text"] as const;
export const MAX_BATCH_STEPS = 50;
export const DEFAULT_WAIT_MS = 15_000;
export const DEFAULT_TEXT_CHARS = 4_000;

export function tabParam() {
	return Type.Optional(
		Type.String({ description: "ID or URL/title; default target." }),
	);
}

function optionalFields(fields: Record<string, TSchema>) {
	return Object.fromEntries(
		Object.entries(fields).map(([key, schema]) => [key, Type.Optional(schema)]),
	);
}

const locatorFields = optionalFields({
	ref: Type.String({ minLength: 1 }),
	selector: Type.String({ minLength: 1 }),
	x: Type.Number(),
	y: Type.Number(),
});
const target = { $ref: "#/$defs/target" } as TSchema;
const elementFields = {
	ref: locatorFields.ref,
	selector: locatorFields.selector,
};
const timeout = Type.Optional(
	Type.Integer({
		minimum: 1,
		description: "Ms; eval 30000, wait 15000.",
	}),
);
const key = Type.String({
	minLength: 1,
	description: "Key or chord; type sends after text.",
});
const value = Type.String({ description: "Fill text or wait value." });

const ACTION_FIELDS = {
	navigate: {
		url: Type.String({ description: "HTTP(S) URL." }),
		init: Type.Optional(Type.String({ description: "JS before load." })),
	},
	click: locatorFields,
	type: {
		...locatorFields,
		text: Type.Optional(Type.String()),
		key: Type.Optional(key),
		per_char: Type.Optional(
			Type.Boolean({ description: "Send individual keys." }),
		),
		replace: Type.Optional(Type.Boolean({ description: "Clear first." })),
	},
	fill: {
		...locatorFields,
		value: Type.Optional(value),
	},
	press: { ...locatorFields, key },
	hover: locatorFields,
	drag: { from: target, to: target },
	scroll: {
		...elementFields,
		dy: Type.Optional(Type.Number({ description: "CSS px down." })),
		dx: Type.Optional(Type.Number({ description: "CSS px right." })),
	},
	upload: {
		...elementFields,
		paths: Type.Array(Type.String(), {
			minItems: 1,
			description: "Absolute file paths.",
		}),
	},
	eval: {
		js: Type.String({ description: "Awaited page JS." }),
		timeout,
	},
	wait: {
		kind: Type.Enum(WAIT_KINDS, { description: "Wait condition." }),
		value,
		timeout,
	},
};

type StepAction = keyof typeof ACTION_FIELDS;
export const ACT_STEP_ACTIONS = Object.keys(ACTION_FIELDS) as StepAction[];
export const ACT_ACTIONS = [...ACT_STEP_ACTIONS, "batch"] as const;

const actCommon = {
	tab: tabParam(),
	see: Type.Optional(
		Type.Enum(SEE_MODES, {
			description: "Append snapshot; diffs are already included.",
		}),
	),
};

// Keep the public root flat for providers. Per-action checks live in the executor
// before any browser I/O, so the serialized schema stays small.
const optional = Type.Optional(Type.Boolean());
const fieldNames = [
	...new Set(
		Object.values(ACTION_FIELDS).flatMap((fields) => Object.keys(fields)),
	),
];
const rawActionFields = Object.fromEntries(
	fieldNames.map((name) => [
		name,
		Type.Optional({ $ref: `#/properties/${name}` } as TSchema),
	]),
);
const validatedStep = Type.Object(
	{
		action: Type.Enum(ACT_STEP_ACTIONS),
		tab: Type.Optional({ $ref: "#/properties/tab" } as TSchema),
		see: Type.Optional({ $ref: "#/properties/see" } as TSchema),
		optional,
		...rawActionFields,
	},
	{ additionalProperties: false },
);
const actionFields = optionalFields(
	Object.fromEntries(Object.values(ACTION_FIELDS).flatMap(Object.entries)),
);
export const ACT_PARAMETERS = Type.Object(
	{
		action: Type.Enum(ACT_ACTIONS, {
			description:
				"click/hover/fill: ref, selector or x+y; type/press may click first; wait: kind+value; batch: steps.",
		}),
		...actCommon,
		...actionFields,
		steps: Type.Optional(
			Type.Array({ $ref: "#/$defs/validatedStep" } as TSchema, {
				minItems: 1,
				maxItems: MAX_BATCH_STEPS,
				description:
					"Several steps in one call; omitted tab follows target; optional skips known failures.",
			}),
		),
	},
	{
		additionalProperties: false,
		$defs: {
			target: Type.Object(locatorFields, { additionalProperties: false }),
			validatedStep,
		},
	},
);

// Keep per-action checks before browser I/O. Providers may drop root branches.
export function extraActField(
	action: string,
	params: Record<string, unknown>,
): string | undefined {
	const allowed =
		action === "batch"
			? { steps: true }
			: Object.hasOwn(ACTION_FIELDS, action)
				? ACTION_FIELDS[action as StepAction]
				: undefined;
	if (allowed === undefined) return undefined;
	return Object.keys(params).find(
		(key) =>
			key !== "action" &&
			!Object.hasOwn(actCommon, key) &&
			!Object.hasOwn(allowed, key),
	);
}

const snapshotFields = {
	mode: Type.Optional(
		Type.Enum(SEE_MODES, {
			description: "Default refs; query returns refs and text.",
		}),
	),
	query: Type.Optional(
		Type.String({
			description: "Match controls/text or network URLs.",
		}),
	),
	ref: Type.Optional(Type.String({ description: "Inspect element." })),
	selector: Type.Optional(Type.String()),
};

export const SEE_PARAMETERS = Type.Object(
	{
		...snapshotFields,
		offset: Type.Optional(
			Type.Integer({ minimum: 0, description: "Text offset." }),
		),
		limit: Type.Optional(
			Type.Integer({ minimum: 1, description: "Text chars; default 4000." }),
		),
		since: Type.Optional(
			Type.Literal("action", {
				description: "Network since last action.",
			}),
		),
		logs: Type.Optional(
			Type.Enum(["console", "network"] as const, {
				description: "Logs instead of snapshot.",
			}),
		),
		request: Type.Optional(
			Type.String({
				description: "Network body only.",
			}),
		),
		clear: Type.Optional(
			Type.Boolean({
				description: "Clear logs.",
			}),
		),
		tab: tabParam(),
	},
	{ additionalProperties: false },
);
