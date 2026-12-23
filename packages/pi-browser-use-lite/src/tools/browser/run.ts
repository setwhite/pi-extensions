import type { Bridge } from "../../bridge/index.ts";
import type { ResolvedConfig } from "../../config/index.ts";
import { logsText, type Snapshot } from "../../format/index.ts";
import { saveScreenshots } from "../../fs/index.ts";
import {
	type ActionName,
	BridgeError,
	DEFAULT_COMMAND_TIMEOUT_MS,
} from "../../protocol/index.ts";
import type { SessionTarget } from "../exec/common.ts";
import { expectResponse, interact } from "./interaction.ts";
import { observations } from "./observe.ts";
import { clip, delta, json, observation } from "./page.ts";
import { BATCH_MS, plan, type Step, WAIT_USAGE } from "./steps.ts";
import { tabLine, tabs } from "./tabs.ts";

export interface Session {
	bridge: Pick<Bridge, "start" | "waitForFirstPoll" | "send">;
	config: ResolvedConfig;
	sessionKey: string;
	target: SessionTarget;
	signal?: AbortSignal;
}

function createBatch(session: Session, signal: AbortSignal, lines: string[]) {
	const {
		bridge,
		sessionKey,
		config: { output: limits },
	} = session;
	async function send<T>(
		action: ActionName,
		params: Record<string, unknown> = {},
		timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
	): Promise<T> {
		if (signal.aborted)
			throw new BridgeError("aborted", `stopped before ${action}`);
		return (await bridge.send(
			action,
			{ ...params, sessionKey },
			{ timeoutMs, signal },
		)) as T;
	}
	return {
		session,
		send,
		...observations(
			(args) => send<Snapshot>("page.snapshot", args),
			limits,
			signal,
		),
		add(text?: string) {
			if (text) lines.push(text);
		},
	};
}
export type Batch = ReturnType<typeof createBatch>;

function output(
	lines: string[],
	completed: number,
	skipped: number,
	error?: BridgeError,
	phase = "",
	step?: Step,
) {
	const info = error && { ...error.details.error };
	if (
		info?.class === "timeout" &&
		info.execution !== "not_executed" &&
		step?.op === "wait" &&
		step.kind === "text" &&
		step.value.startsWith("text:")
	)
		info.hint = [info.hint, WAIT_USAGE].filter(Boolean).join(" ");
	const failure: string[] = [];
	if (info) {
		const hint =
			info.class === "no_target"
				? "open a page first"
				: info.class === "tab_not_found"
					? 'use ["tabs"]'
					: info.hint;
		const where = phase
			? phase
			: info.class === "bad_args" && !completed && !skipped
				? ""
				: `step ${completed + skipped + 1} `;
		failure.push(`${where}${info.class}: ${clip(info.message, 1200)}`);
		if (hint) failure.push(hint);
		failure.push(
			`${completed} completed${skipped ? `, ${skipped} skipped` : ""}`,
		);
	}
	// Drop whole earlier blocks before sacrificing the final answer or error.
	const header = failure.join("\n");
	const blocks: string[] = [];
	let remaining = 8000 - header.length - 42;
	for (const item of lines.toReversed()) {
		if (item.length > remaining && blocks.length) break;
		blocks.unshift(clip(item, remaining));
		remaining -= item.length + 1;
	}
	const truncated = blocks.length !== lines.length || remaining < -1;
	const text =
		[header, truncated ? "[output truncated]" : "", ...blocks]
			.filter(Boolean)
			.join("\n") || "ok";
	return {
		content: [{ type: "text" as const, text }],
		isError: !!info,
		details: { ok: !info, completed, skipped, truncated, error: info },
	};
}

async function execute(
	batch: Batch,
	step: Step,
	next: Step | undefined,
	waitForAction: boolean,
) {
	const {
		session: { config },
		add,
		send,
		locate,
	} = batch;
	const limits = config.output;
	switch (step.op) {
		case "open":
		case "go":
		case "tabs":
		case "use":
		case "close":
			return tabs(batch, step);
		case "read":
		case "text":
		case "changes":
			add(await batch.observe(step));
			break;
		case "inspect": {
			const { element } = await send<Snapshot>("page.inspect", {
				...(await locate(step.value)),
			});
			add(json(element, limits.refsChars));
			break;
		}

		case "wait": {
			const { kind, value } = step;
			const timeoutMs = step.timeout ?? 15000;
			await send("page.waitFor", { kind, value, timeoutMs }, timeoutMs + 2000);
			break;
		}
		case "eval": {
			const timeoutMs = step.timeout ?? DEFAULT_COMMAND_TIMEOUT_MS;
			const result = await send<{ value?: unknown; note?: string }>(
				"page.evaluate",
				{ js: step.value, timeoutMs },
				timeoutMs + 2000,
			);
			add(json(result.value, limits.evalChars));
			add(result.note);
			break;
		}
		case "cdp": {
			const result = await send<{ result: unknown }>("cdp.call", {
				method: step.value,
				params: step.params,
			});
			add(json(result.result, limits.evalChars));
			break;
		}
		case "request":
			add(
				json(
					await send("page.network.get", { requestId: step.value }),
					limits.evalChars,
				),
			);
			break;
		case "network":
		case "console": {
			const logs = await send<{ records: unknown[]; note?: string }>(
				step.op === "network" ? "page.network.list" : "page.console.list",
				{
					...(step.op === "network" && {
						query: step.value || undefined,
						since: step.since ? "action" : undefined,
						...(waitForAction && { waitForAction }),
					}),
				},
			);
			add(logsText(step.op, logs.records, logs.note, 4000));
			break;
		}
		case "shot": {
			const fullPage = step.value === "full";
			const { images, format } = await send<{
				images: { data: string }[];
				format?: "png" | "jpeg";
			}>(
				"page.screenshot",
				{ fullPage, format: config.screenshot.format },
				fullPage ? BATCH_MS : DEFAULT_COMMAND_TIMEOUT_MS,
			);
			if (!images?.length)
				throw new BridgeError("page_error", "no screenshot returned");
			add(
				(
					await saveScreenshots({
						...config.screenshot,
						format: format ?? config.screenshot.format,
						images,
					})
				).join("\n"),
			);
			break;
		}
		default:
			return interact(batch, step, next);
	}
}

export async function runBrowser(session: Session, input: unknown) {
	const { bridge, config, target } = session;
	const lines: string[] = [];
	let completed = 0;
	let skipped = 0;
	let phase = "";
	let step: Step | undefined;
	let waitForNetwork = false;
	const budget = AbortSignal.timeout(BATCH_MS);
	const signal = session.signal
		? AbortSignal.any([session.signal, budget])
		: budget;
	const batch = createBatch(session, signal, lines);
	const { add } = batch;
	try {
		const steps = plan(input, config.tools);
		if (signal.aborted) throw new BridgeError("aborted", "cancelled");
		await bridge.start();
		if (!(await bridge.waitForFirstPoll()).connected)
			throw new BridgeError("extension_missing", "check /chrome status");
		for (let i = 0; i < steps.length; i++) {
			step = steps[i];
			if (!step) throw new Error("missing step");
			const next = steps[i + 1];
			const feedback = await execute(batch, step, next, waitForNetwork);
			waitForNetwork =
				next?.op === "network" &&
				feedback !== "skipped" &&
				feedback?.adopted === undefined &&
				expectResponse(step);
			if (feedback === "skipped") {
				skipped++;
				add(`skipped ${i + 1}: label missing`);
				continue;
			}
			completed++;
			if (
				!next &&
				config.tools.chrome_see.enabled &&
				(step.op === "use" ||
					step.op === "go" ||
					(step.op === "open" && step.value))
			) {
				phase = "navigation preview ";
				add(await batch.observe({ op: "read", value: "" }, undefined, true));
			}
			if (!feedback) continue;
			if (feedback.adopted !== undefined) target.set(feedback.adopted);
			for (const tab of feedback.opened ?? []) add(`opened ${tabLine(tab)}`);
			add(feedback.note);
			const replacement = step.op === "type" && step.replace && !step.key;
			if (replacement) {
				const state =
					feedback.fieldChanged === undefined
						? "replacement sent; value not verified"
						: feedback.fieldChanged
							? "field changed"
							: "field unchanged";
				add(`step ${i + 1}: ${state}`);
			}
			// Report an inline observation failure against the read, never the successful input.
			if (feedback.snapshotError) {
				if (observation(next))
					throw new BridgeError("page_error", feedback.snapshotError);
				add(`diff unavailable: ${feedback.snapshotError}`);
			} else if (
				config.tools.chrome_see.enabled &&
				expectResponse(step) &&
				feedback.snapshot &&
				!feedback.adopted &&
				(!next || (next.op === "read" && !next.value))
			) {
				if (!next) phase = "action feedback ";
				add(
					await batch.afterAction(
						feedback.snapshot,
						feedback.changed,
						step.op !== "click",
						!!next,
					),
				);
				if (next) {
					i++;
					completed++;
				}
			} else if (observation(next) && feedback.snapshot) {
				add(
					await batch.observe(
						next,
						feedback.snapshot,
						false,
						feedback.textChanged === false,
					),
				);
				i++;
				completed++;
			} else if (!next) {
				const change = feedback.changed;
				if (
					!replacement ||
					change?.added ||
					change?.removed ||
					change?.updated ||
					change?.note
				)
					add(delta(change));
			}
		}
		return output(lines, completed, skipped);
	} catch (error) {
		const failure = budget.aborted
			? new BridgeError("timeout", "batch deadline", "unknown")
			: error instanceof BridgeError
				? error
				: new BridgeError(
						"page_error",
						error instanceof Error ? error.message : String(error),
					);
		return output(lines, completed, skipped, failure, phase, step);
	}
}
