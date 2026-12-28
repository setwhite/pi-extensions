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
	after?: string[];
	subagents?: number;
}

export interface SteerParameters {
	action: "steer";
	id: string;
	message: string;
	after?: string[];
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

// 不用根部 oneOf：OpenAI Responses 默认 strict 编译会判分支与根 required 冲突。
// 各动作的必填字段在 execute 里校验。
export const parameters = Type.Unsafe<SubagentParameters>({
	type: "object",
	additionalProperties: false,
	properties: {
		action: {
			type: "string",
			enum: ["spawn", "steer", "inspect", "stop"],
			description:
				"For spawn, pass id and objective. For steer, pass id and message. For stop, pass id. Omit id on inspect to list all runs.",
		},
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
		after: {
			type: "array",
			items: ID,
			description:
				"For spawn or steer: ids of existing subagents to wait for. Starts when they are done and receives their results directly.",
		},
		cwd: {
			...nonEmptyString,
			description: "Use @id to work in that subagent's directory or worktree.",
		},
		worktree: {
			type: "boolean",
			description: "Create a separate Git worktree. Omit to run in cwd.",
		},
		subagents: {
			type: "integer",
			minimum: 1,
			description:
				"Let it run up to this many subagents of its own. Omit unless its task must be split further.",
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
		message: {
			...nonEmptyString,
			description: "Interrupts a running child first.",
		},
		removeWorktree: {
			type: "boolean",
			description: "Default false. Removal may discard unmerged changes.",
		},
	},
	required: ["action"],
});
