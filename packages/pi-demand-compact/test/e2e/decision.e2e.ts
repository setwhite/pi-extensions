import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import * as sdk from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import { archive, file, pairs, prompt } from "../boundary/decision.ts";

// Opt in to one arm at a time. Both have the same file, tools and reply budget.
const mode = process.env.PI_E2E_DECISION;
if (mode !== undefined && mode !== "inline" && mode !== "ondemand")
	throw new Error("PI_E2E_DECISION must be inline or ondemand");

const restrict: sdk.ExtensionFactory = (pi) => {
	pi.on("tool_call", (event, ctx) => {
		if (
			event.toolName === "read" &&
			typeof event.input.path === "string" &&
			resolve(ctx.cwd, event.input.path) === join(ctx.cwd, file)
		)
			return;
		return { block: true, reason: "Only the supplied file is available." };
	});
};

for (const pair of pairs) {
	for (const [index, example] of pair.cases.entries()) {
		it.skipIf(!mode)(`decision: ${pair.name} #${index + 1}`, async () => {
			const page = await archive(pair.request, example.fact);
			const input = prompt(pair.question, mode === "inline" ? page : undefined);
			let evidenceVisible = input.includes(example.fact);
			let reads = 0;
			let failedReads = 0;
			let tokens = 0;
			let result = "unfinished";
			try {
				await withLivePi(
					sdk,
					{ extensions: [restrict], tools: ["read"], maxReplies: 5 },
					async (session) => {
						await session.bindExtensions({});
						expect(session.getActiveToolNames()).toEqual(["read"]);
						await writeFile(join(session.sessionManager.getCwd(), file), page, {
							flag: "wx",
						});
						session.subscribe((event) => {
							if (
								event.type === "message_end" &&
								event.message.role === "assistant"
							)
								tokens += event.message.usage.totalTokens;
							if (
								event.type === "tool_execution_end" &&
								event.toolName === "read"
							) {
								reads++;
								if (event.isError) failedReads++;
								else if (
									JSON.stringify(event.result.content).includes(example.fact)
								)
									evidenceVisible = true;
							}
						});
						await session.prompt(input);
						const reply = session.getLastAssistantText()?.trim();
						result =
							reply === example.expected
								? "correct"
								: pair.cases.some((c) => c.expected === reply)
									? "wrong"
									: "invalid";
						expect(reply).toBe(example.expected);
						expect(
							evidenceVisible,
							"Decision made without the distinguishing record",
						).toBe(true);
					},
				);
			} finally {
				console.log(
					JSON.stringify({
						mode,
						pair: pair.name,
						index,
						reads,
						failedReads,
						evidenceVisible,
						tokens,
						result,
					}),
				);
			}
		});
	}
}
