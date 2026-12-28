import type { Envelope, Handoff, Turn } from "../protocol/index.ts";
import type { Nodes } from "./graph.ts";

/** 结算信封里交给下游的部分。 */
export function handoffOf(envelope: Envelope): Handoff {
	return {
		text: envelope.summary,
		truncated: envelope.truncated,
		output: envelope.paths.output,
		worktree: envelope.paths.worktree,
	};
}

/** 上游结果拼成一段 Markdown，直接进下游的提示，不经过父代理的上下文。 */
export function resultsText(nodes: Nodes, turn: Turn): string {
	const parts = turn.after.map(({ id, turn: index }) => {
		const result = nodes.get(id)?.turns[index]?.result ?? {};
		const lines = [`## ${id}`, result.text ?? "(no text)"];
		if (result.output !== undefined)
			lines.push(
				result.truncated
					? `(truncated; full text: ${result.output})`
					: `(full text: ${result.output})`,
			);
		if (result.worktree !== undefined)
			lines.push(`(its worktree: ${result.worktree})`);
		return lines.join("\n");
	});
	return parts.length === 0
		? ""
		: ["# Results from other subagents", ...parts].join("\n\n");
}

/** 父代理没见过这些上游结果，在下游的通知里补上指针。 */
export function inputsOf(nodes: Nodes, turn: Turn): Envelope["inputs"] {
	const inputs = turn.after.map(({ id, turn: index }) => {
		const output = nodes.get(id)?.turns[index]?.result?.output;
		return output === undefined ? { id } : { id, output };
	});
	return inputs.length === 0 ? undefined : inputs;
}
