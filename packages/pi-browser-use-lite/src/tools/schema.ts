import { type TSchema, Type } from "typebox";

export const SEE_MODES = ["refs", "text", "changes", "full"] as const;
export const WAIT_KINDS = ["selector", "expression", "text"] as const;
export const MAX_BATCH_STEPS = 50;
export const DEFAULT_WAIT_MS = 15_000;

export function tabParam() {
	return Type.Optional(
		Type.String({
			description: "ID or URL/title match. Default: target.",
		}),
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
const field = Type.Object(
	{ ...locatorFields, value: Type.String() },
	{ additionalProperties: false },
);
const elementFields = {
	ref: locatorFields.ref,
	selector: locatorFields.selector,
};
const timeout = Type.Optional(
	Type.Integer({
		minimum: 1,
		description: `Eval or condition wait (default ${DEFAULT_WAIT_MS} for wait). Not a sleep.`,
	}),
);
const key = Type.String({
	minLength: 1,
	description: "Key or chord. Type: send after text.",
});
const value = Type.String({ description: "Fill text, or wait value." });

const ACTION_FIELDS = {
	navigate: {
		url: Type.String({ description: "Absolute HTTP(S) URL." }),
		init_script: Type.Optional(Type.String()),
	},
	click: locatorFields,
	type: {
		...locatorFields,
		text: Type.Optional(Type.String()),
		key: Type.Optional(key),
		perCharacter: Type.Optional(
			Type.Boolean({ description: "Send individual keys." }),
		),
		replace: Type.Optional(
			Type.Boolean({ description: "Clear before typing." }),
		),
	},
	fill: {
		...locatorFields,
		value: Type.Optional(value),
		fields: Type.Optional(
			Type.Array(field, {
				minItems: 1,
				description: "Locator + value per field.",
			}),
		),
	},
	press: { ...locatorFields, key },
	hover: locatorFields,
	drag: { from: target, to: target },
	scroll: {
		...elementFields,
		dy: Type.Optional(Type.Number({ description: "CSS pixels down." })),
		dx: Type.Optional(Type.Number({ description: "CSS pixels right." })),
	},
	upload: {
		...elementFields,
		paths: Type.Array(Type.String(), {
			minItems: 1,
			description: "Absolute paths. Target one input.",
		}),
	},
	eval: {
		js: Type.String({ description: "Await JS in the page." }),
		timeout_ms: timeout,
	},
	wait: {
		kind: Type.Enum(WAIT_KINDS, { description: "Wait for value." }),
		value,
		timeout_ms: timeout,
	},
};

type StepAction = keyof typeof ACTION_FIELDS;
export const ACT_STEP_ACTIONS = Object.keys(ACTION_FIELDS) as StepAction[];
export const ACT_ACTIONS = [...ACT_STEP_ACTIONS, "batch"] as const;

const actCommon = {
	tab: tabParam(),
	see: Type.Optional(
		Type.Enum(SEE_MODES, {
			description:
				"Append a snapshot. Action results already include their diff.",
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
		...actCommon,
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
				"click/hover/fill: ref, selector or x+y; type/press click first. scroll/upload: ref or selector optional. wait needs kind and value. batch takes steps.",
		}),
		...actCommon,
		...actionFields,
		steps: Type.Optional(
			Type.Array({ $ref: "#/$defs/validatedStep" } as TSchema, {
				minItems: 1,
				maxItems: MAX_BATCH_STEPS,
				description:
					"Several steps in one call; inherit tab; optional skips known failures.",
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
			description: "Default refs.",
		}),
	),
	query: Type.Optional(
		Type.String({
			description: "Match controls, text lines or network URLs.",
		}),
	),
	ref: Type.Optional(Type.String({ description: "Inspect one element." })),
	selector: Type.Optional(Type.String()),
};

export const SEE_PARAMETERS = Type.Object(
	{
		...snapshotFields,
		offset: Type.Optional(
			Type.Integer({ minimum: 0, description: "Text offset after query." }),
		),
		limit: Type.Optional(
			Type.Integer({ minimum: 1, description: "Text chars." }),
		),
		since: Type.Optional(
			Type.Literal("action", {
				description: "Network starts since last action.",
			}),
		),
		logs: Type.Optional(
			Type.Enum(["console", "network"] as const, {
				description: "No snapshot except query.",
			}),
		),
		request_id: Type.Optional(
			Type.String({
				description: "Network body; omit filters and clear.",
			}),
		),
		clear: Type.Optional(
			Type.Boolean({
				description: "Clear listed logs.",
			}),
		),
		tab: tabParam(),
	},
	{ additionalProperties: false },
);
