import { Type } from "typebox";
import type { Config } from "../config/index.ts";
import { STATUSES } from "../plan/index.ts";

export function buildParameters(plan: Config["plan"]) {
	const order =
		"Send tasks in order, including unchanged tasks. An empty list clears it.";
	return Type.Object(
		{
			tasks: Type.Array(
				Type.Object(
					{
						content: Type.String({
							description: `Write one short imperative line. Limit ${plan.maxSubjectChars} characters after trimming.`,
						}),
						status: Type.Enum(STATUSES),
					},
					{ additionalProperties: false },
				),
				{
					maxItems: plan.maxTasks,
					description: plan.requireSingleInProgress
						? `${order} Use at most one in_progress task.`
						: order,
				},
			),
		},
		{ additionalProperties: false },
	);
}
