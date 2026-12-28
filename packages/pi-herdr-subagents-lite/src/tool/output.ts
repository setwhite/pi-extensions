import { Type } from "typebox";
import type { FleetRow, Started, Stopped } from "../fleet/index.ts";

const strings = { type: "array", items: { type: "string" } } as const;

export type SubagentOutput = Started | Stopped | { runs: FleetRow[] };

/** 只给脚本看。字段随动作不同，所以不列必填项。 */
export const outputSchema = Type.Unsafe<SubagentOutput>({
	type: "object",
	properties: {
		id: { type: "string" },
		status: { type: "string" },
		waitingFor: strings,
		worktree: { type: "string" },
		worktreeCleanup: { type: "string" },
		alsoCancelled: strings,
		runs: {
			type: "array",
			description: "inspect only",
			items: {
				type: "object",
				properties: {
					id: { type: "string" },
					status: { type: "string" },
					waitingFor: strings,
					runningSec: { type: "number" },
					latest: { type: "string" },
					cwd: { type: "string" },
					worktree: { type: "string" },
					output: { type: "string" },
					children: { type: "array", items: { type: "object" } },
				},
			},
		},
	},
});
