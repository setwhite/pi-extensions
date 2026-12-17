import { type TSchema, Type } from "typebox";

export const SEE_MODES = ["refs", "text", "changes", "full"] as const;
export const WAIT_KINDS = ["selector", "expression", "text"] as const;
export const MAX_BATCH_STEPS = 50;
export const DEFAULT_WAIT_MS = 15_000;

export function tabParam() {
	return Type.Optional(
		Type.String({
			description: "ID or URL/title substring. Default: target.",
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
const required = (...fields: string[]) => ({ required: fields });
const forbid = (...fields: string[]) => ({
	not: { anyOf: fields.map((field) => required(field)) },
});
const locatorOneOf = [
	{ ...required("ref"), ...forbid("selector", "x", "y") },
	{ ...required("selector"), ...forbid("ref", "x", "y") },
	{ ...required("x", "y"), ...forbid("ref", "selector") },
];
const locator = { $ref: "#/$defs/locator" };
const optionalLocator = { $ref: "#/$defs/optionalLocator" };
const locatorSchema = { oneOf: locatorOneOf };
const optionalLocatorSchema = {
	oneOf: [{ ...forbid("ref", "selector", "x", "y") }, ...locatorOneOf],
};
const displayTarget = Type.Object(locatorFields, {
	additionalProperties: false,
});
const validatedTarget = Type.Object(locatorFields, {
	additionalProperties: false,
	allOf: [locator],
});
const displayField = Type.Object(
	{ ...locatorFields, value: Type.String() },
	{ additionalProperties: false },
);
const validatedField = Type.Object(
	{ ...locatorFields, value: Type.String() },
	{ additionalProperties: false, allOf: [locator] },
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
		text: Type.Optional(Type.String({ description: "Type text." })),
		key: Type.Optional(key),
		perCharacter: Type.Optional(
			Type.Boolean({ description: "Type per key instead of one insert." }),
		),
		replace: Type.Optional(
			Type.Boolean({ description: "Clear before typing." }),
		),
	},
	fill: {
		...locatorFields,
		value: Type.Optional(value),
		fields: Type.Optional(
			Type.Array(displayField, {
				minItems: 1,
				description: "Multiple fields: each needs a locator and value.",
			}),
		),
	},
	press: { ...locatorFields, key },
	hover: locatorFields,
	drag: { from: displayTarget, to: displayTarget },
	scroll: {
		dy: Type.Optional(Type.Number({ description: "CSS pixels down." })),
		dx: Type.Optional(Type.Number({ description: "CSS pixels right." })),
	},
	upload: {
		paths: Type.Array(Type.String(), {
			minItems: 1,
			description: "Absolute paths for the next file chooser.",
		}),
	},
	eval: { js: Type.String({ description: "Await JS in the page." }) },
	wait: {
		kind: Type.Enum(WAIT_KINDS, { description: "Wait for value." }),
		value,
		timeout_ms: Type.Optional(
			Type.Integer({
				minimum: 1,
				description: `A positive integer in milliseconds. Default: ${DEFAULT_WAIT_MS}.`,
			}),
		),
	},
};

type StepAction = keyof typeof ACTION_FIELDS;
export const ACT_STEP_ACTIONS = Object.keys(ACTION_FIELDS) as StepAction[];
export const ACT_ACTIONS = [...ACT_STEP_ACTIONS, "batch"] as const;

const actCommon = {
	tab: tabParam(),
	see: Type.Optional(
		Type.Enum(SEE_MODES, { description: "Append a snapshot." }),
	),
};

const constraints: Partial<Record<StepAction, object>> = {
	click: { allOf: [locator] },
	hover: { allOf: [locator] },
	type: {
		allOf: [optionalLocator],
		anyOf: [{ required: ["text"] }, { required: ["key"] }],
	},
	press: { allOf: [optionalLocator], required: ["key"] },
	fill: {
		oneOf: [
			{
				required: ["fields"],
				not: {
					anyOf: ["ref", "selector", "x", "y", "value"].map((field) => ({
						required: [field],
					})),
				},
				allOf: [
					{
						properties: {
							fields: { items: { $ref: "#/$defs/validatedField" } },
						},
					},
				],
			},
			{
				allOf: [locator],
				required: ["value"],
				not: { required: ["fields"] },
			},
		],
	},
	drag: {
		allOf: [
			{
				properties: {
					from: { $ref: "#/$defs/validatedTarget" },
					to: { $ref: "#/$defs/validatedTarget" },
				},
			},
		],
	},
};

function actionBranch(action: string, required: object, step: boolean) {
	const fields =
		action === "batch"
			? ["steps"]
			: Object.keys(ACTION_FIELDS[action as StepAction]);
	return {
		properties: { action: { const: action } },
		propertyNames: {
			enum: ["action", "tab", "see", ...(step ? ["optional"] : []), ...fields],
		},
		...constraints[action as StepAction],
		...required,
	};
}

function requiredFields(action: StepAction): object {
	if (action === "navigate") return { required: ["url"] };
	if (action === "drag") return { required: ["from", "to"] };
	if (action === "upload") return { required: ["paths"] };
	if (action === "eval") return { required: ["js"] };
	if (action === "wait") return { required: ["kind", "value"] };
	return {};
}

// Keep the public root flat for providers; conditions reject mixed action fields.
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
	{
		additionalProperties: false,
		dependentSchemas: { action: { $ref: "#/$defs/actionBranches" } },
	},
);
// Codemode renders only these visible step fields; dependentSchemas validates the rest.
const step = Type.Object(
	{ action: Type.Enum(ACT_STEP_ACTIONS), ...actCommon, optional },
	{ additionalProperties: true },
);

const actionFields = optionalFields(
	Object.fromEntries(Object.values(ACTION_FIELDS).flatMap(Object.entries)),
);
export const ACT_PARAMETERS = Type.Object(
	{
		action: Type.Enum(ACT_ACTIONS, {
			description:
				"Locator: ref, selector or x+y. click/hover/fill need one; type/press click it first.",
		}),
		...actCommon,
		...actionFields,
		steps: Type.Optional(
			Type.Array(step, {
				minItems: 1,
				maxItems: MAX_BATCH_STEPS,
				description:
					"Batch: same actions in order. Inherit tab; optional skips failures.",
			}),
		),
	},
	{
		additionalProperties: false,
		$defs: {
			locator: locatorSchema,
			optionalLocator: optionalLocatorSchema,
			validatedTarget,
			validatedField,
			validatedStep,
			actionBranches: {
				oneOf: ACT_STEP_ACTIONS.map((action) =>
					actionBranch(action, requiredFields(action), true),
				),
			},
		},
		dependentSchemas: {
			steps: {
				properties: { steps: { items: { $ref: "#/$defs/validatedStep" } } },
			},
			action: {
				oneOf: [
					actionBranch("batch", { required: ["steps"] }, false),
					{ $ref: "#/$defs/actionBranches" },
				],
			},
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
			description: "Default: refs.",
		}),
	),
	query: Type.Optional(
		Type.String({
			description: "Refs/full: match name, text, tag or role.",
		}),
	),
	ref: Type.Optional(Type.String({ description: "Inspect one element." })),
	selector: Type.Optional(Type.String()),
};

export const SEE_PARAMETERS = Type.Object(
	{
		...snapshotFields,
		logs: Type.Optional(
			Type.Enum(["console", "network"] as const, {
				description: "Omit mode, query, ref, and selector.",
			}),
		),
		request_id: Type.Optional(
			Type.String({
				description:
					"Read network bodies. Omit snapshot fields and clear. Logs: network only.",
			}),
		),
		clear: Type.Optional(
			Type.Boolean({
				description: "Log lists only. Clear after reading.",
			}),
		),
		tab: tabParam(),
	},
	{
		additionalProperties: false,
		// A root oneOf hides the object fields in codemode's api().
		dependentSchemas: {
			logs: { propertyNames: { enum: ["logs", "clear", "request_id", "tab"] } },
			request_id: {
				propertyNames: { enum: ["request_id", "logs", "tab"] },
				properties: { logs: { const: "network" } },
			},
			clear: { required: ["logs"] },
		},
	},
);
