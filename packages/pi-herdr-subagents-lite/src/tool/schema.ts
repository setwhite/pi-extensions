import { Type } from "typebox";

export interface SpawnParameters {
	action: "spawn";
	id: string;
	objective: string;
	context?: string;
	cwd?: string;
	worktree?: boolean;
	tools?: string[];
	skills?: string[];
	model?: string;
	thinking?: string;
}

export interface SteerParameters {
	action: "steer";
	id: string;
	message: string;
}

export interface InspectParameters {
	action: "inspect";
	id?: string;
}

export interface StopParameters {
	action: "stop";
	id: string;
	/** 默认 false；worktree 里可能有未合并的改动，只有显式要求才删。 */
	removeWorktree?: boolean;
}

export type SubagentParameters =
	| SpawnParameters
	| SteerParameters
	| InspectParameters
	| StopParameters;

const ID = { type: "string", pattern: "^[a-z][a-z0-9_-]{0,31}$" } as const;
const nonEmptyString = { type: "string", minLength: 1 } as const;
const strings = { type: "array", items: nonEmptyString } as const;

/** 只写模型猜不到或容易猜反的字段；id/cwd 看名字就够。 */
const actionSchema = {
	type: "object",
	oneOf: [
		{
			type: "object",
			additionalProperties: false,
			properties: {
				action: { type: "string", const: "spawn" },
				id: ID,
				objective: {
					...nonEmptyString,
					description:
						"State the goal, constraints, and expected deliverable. Ask for concise findings and supporting evidence.",
				},
				context: {
					type: "string",
					description:
						"Pass only relevant background. Prefer file paths over pasted content.",
				},
				cwd: nonEmptyString,
				worktree: {
					type: "boolean",
					description: "Create a separate Git worktree. Omit to run in cwd.",
				},
				tools: {
					...strings,
					description: "Replaces default tool set; keep codemode if present.",
				},
				skills: {
					...strings,
					description: "Extra skill paths.",
				},
				model: {
					...nonEmptyString,
					description:
						"Omit unless the user named a model; the child then uses the default from pi settings.",
				},
				thinking: {
					...nonEmptyString,
					description:
						"Omit unless the user asked for a level; the child then uses the default from pi settings.",
				},
			},
			required: ["action", "id", "objective"],
		},
		{
			type: "object",
			additionalProperties: false,
			properties: {
				action: { type: "string", const: "steer" },
				id: ID,
				message: {
					...nonEmptyString,
					description: "Interrupts a running child first.",
				},
			},
			required: ["action", "id", "message"],
		},
		{
			type: "object",
			additionalProperties: false,
			properties: {
				action: { type: "string", const: "inspect" },
				id: ID,
			},
			required: ["action"],
		},
		{
			type: "object",
			additionalProperties: false,
			properties: {
				action: { type: "string", const: "stop" },
				id: ID,
				removeWorktree: {
					type: "boolean",
					description: "Default false. Removal may discard unmerged changes.",
				},
			},
			required: ["action", "id"],
		},
	],
} as const;

// Some providers keep properties and required but drop the root oneOf.
export const parameters = Type.Unsafe<SubagentParameters>({
	...actionSchema,
	additionalProperties: false,
	properties: {
		...Object.fromEntries(
			actionSchema.oneOf.flatMap(({ properties }) =>
				Object.entries(properties),
			),
		),
		action: {
			type: "string",
			enum: actionSchema.oneOf.map(({ properties }) => properties.action.const),
			description:
				"For spawn, pass id and objective. For steer, pass id and message. For stop, pass id. Omit id on inspect to list all runs.",
		},
	},
	required: ["action"],
});
