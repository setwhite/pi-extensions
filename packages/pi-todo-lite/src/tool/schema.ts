import { Type } from "typebox";

// additionalProperties: false 与 plan.ts 的未知键拒绝同一件事
export const TOOL_PARAMETERS = Type.Object(
	{
		tasks: Type.Array(
			Type.Object(
				{
					content: Type.String(),
					status: Type.Union([
						Type.Literal("pending"),
						Type.Literal("in_progress"),
						Type.Literal("completed"),
					]),
				},
				{ additionalProperties: false },
			),
		),
	},
	{ additionalProperties: false },
);
