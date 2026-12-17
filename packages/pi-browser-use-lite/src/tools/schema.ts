import { type TSchema, Type } from "typebox";

export const SEE_MODES = ["refs", "text", "changes", "full"] as const;
export const WAIT_KINDS = ["selector", "expression", "text"] as const;
export const MAX_BATCH_STEPS = 50;
export const DEFAULT_WAIT_MS = 15_000;

export function tabParam() {
	return Type.Optional(
		Type.String({
			description: "ID, URL/title substring. Default: session target.",
		}),
	);
}

function optionalFields(fields: Record<string, TSchema>) {
	return Object.fromEntries(
		Object.entries(fields).map(([key, schema]) => [key, Type.Optional(schema)]),
	);
}

const TARGET_FIELDS = {
	ref: Type.String(),
	selector: Type.String(),
	x: Type.Number({
		description: "Viewport CSS pixels.",
	}),
	y: Type.Number(),
};

const locatorFields = optionalFields(TARGET_FIELDS);
const target = Type.Object(
	// The viewport unit is already stated on the single-action x field.
	{ ...locatorFields, x: Type.Optional(Type.Number()) },
	{ additionalProperties: false },
);

const ACTION_FIELDS = {
	navigate: {
		url: Type.String({ description: "Absolute HTTP(S) URL." }),
		init_script: Type.String(),
	},
	click: TARGET_FIELDS,
	type: {
		text: Type.String({
			description:
				"Type only. Use the focused field. Pass text, press, or both.",
		}),
		perCharacter: Type.Boolean({
			description:
				"Type only. Send key events per character instead of inserting all text at once.",
		}),
		replace: Type.Boolean({
			description: "Type only. Clear before typing. Default false.",
		}),
		press: Type.String({
			description:
				"Type only. Send after typing. Use key for the press action.",
		}),
	},
	fill: {
		fields: Type.Array(
			Type.Object(
				{ ...target.properties, value: Type.String() },
				{ additionalProperties: false },
			),
			{ minItems: 1, description: "Replace each field's content." },
		),
	},
	press: { key: Type.String() },
	hover: TARGET_FIELDS,
	drag: { from: target, to: target },
	scroll: {
		dy: Type.Number({ description: "CSS pixels. Positive down. Default 0." }),
		dx: Type.Number({ description: "CSS pixels. Positive right. Default 0." }),
	},
	upload: {
		paths: Type.Array(Type.String(), {
			minItems: 1,
			description: "Use absolute paths for the next file chooser.",
		}),
	},
	eval: {
		js: Type.String({
			description: "Eval only. Run in the page. Await promises.",
		}),
	},
	wait: {
		kind: Type.Enum(WAIT_KINDS, { description: "Wait only. Pair with value." }),
		value: Type.String({
			description:
				"Wait only. Pass a CSS selector, a truthy JS expression, or a case-sensitive text substring.",
		}),
		timeout_ms: Type.Integer({
			minimum: 1,
			description: `Wait only. Pass a positive integer in milliseconds. Default: ${DEFAULT_WAIT_MS}.`,
		}),
	},
};

type StepAction = keyof typeof ACTION_FIELDS;
export const ACT_STEP_ACTIONS = Object.keys(ACTION_FIELDS) as StepAction[];
export const ACT_ACTIONS = [...ACT_STEP_ACTIONS, "batch"] as const;

const fields = Object.fromEntries(
	Object.values(ACTION_FIELDS).flatMap(Object.entries),
);
const actionFields = optionalFields(fields);
// Strip repeated text before adding TypeBox's non-enumerable optional marker.
const stepFields = optionalFields(
	Object.fromEntries(
		Object.entries(fields).map(([key, { description: _, ...shape }]) => [
			key,
			Type.Unsafe(shape),
		]),
	),
);

const actCommon = {
	tab: tabParam(),
	see: Type.Optional(
		Type.Enum(SEE_MODES, {
			description: "Append a snapshot. Omit to skip it.",
		}),
	),
};

export const ACT_PARAMETERS = Type.Object(
	{
		action: Type.Enum(ACT_ACTIONS, {
			description:
				"For click or hover, pass one locator: ref, a CSS selector, or x and y.",
		}),
		...actCommon,
		...actionFields,
		steps: Type.Optional(
			Type.Array(
				Type.Object(
					{
						action: Type.Enum(ACT_STEP_ACTIONS),
						tab: Type.Optional(Type.String()),
						see: Type.Optional(Type.Enum(SEE_MODES)),
						...stepFields,
						optional: Type.Optional(
							Type.Boolean({
								description: "Continue on failure. Default false.",
							}),
						),
					},
					{ additionalProperties: false },
				),
				{
					minItems: 1,
					maxItems: MAX_BATCH_STEPS,
					description: `Run 1 to ${MAX_BATCH_STEPS} actions in order. Use single-action fields. Omit step tab to use the batch tab.`,
				},
			),
		),
	},
	{ additionalProperties: false },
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
			description: "Match by name, text, tag, or role. Use refs or full mode.",
		}),
	),
	ref: Type.Optional(
		Type.String({ description: "Inspect one element in depth." }),
	),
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
					"Read captured bodies. Omit snapshot fields and clear. If you pass logs, use network.",
			}),
		),
		clear: Type.Optional(
			Type.Boolean({
				description: "Log lists only. Clear after reading. Default false.",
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
