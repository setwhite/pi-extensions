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
import { BATCH_MS, plan, type Step, usage, WAIT_USAGE } from "./steps.ts";
import { tabLine, tabs } from "./tabs.ts";

/** Survives calls. Set while a gesture may have taken effect without a reply. */
export interface Outcome {
	unconfirmed?: string;
}

export interface Session {
	bridge: Pick<Bridge, "start" | "waitForFirstPoll" | "send">;
	config: ResolvedConfig;
	sessionKey: string;
	target: SessionTarget;
	outcome: Outcome;
	signal?: AbortSignal;
}

// Replaying one of these can submit twice.
const gestures: ReadonlySet<Step["op"]> = new Set([
	"click",
	"type",
	"key",
	"drag",
	"upload",
]);
const gestureActions: ReadonlySet<ActionName> = new Set([
	"page.click",
	"page.type",
	"page.key",
	"page.drag",
	"page.upload",
]);
const evidence: ReadonlySet<Step["op"]> = new Set([
	"read",
	"text",
	"changes",
	"inspect",
	"shot",
	"network",
	"console",
	"request",
]);
const pageChanging: ReadonlySet<Step["op"]> = new Set([
	...gestures,
	"open",
	"go",
	"use",
	"hover",
	"scroll",
	"eval",
	"cdp",
]);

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
		try {
			return (await bridge.send(
				action,
				{ ...params, sessionKey },
				{ timeoutMs, signal },
			)) as T;
		} catch (error) {
			if (
				gestureActions.has(action) &&
				error instanceof BridgeError &&
				error.details.error.execution === "unknown"
			)
				session.outcome.unconfirmed = action.slice("page.".length);
			throw error;
		}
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

// waitFor.js reports its own timeout this way. Other timeouts mean that the
// browser did not answer, so the page cannot be read either.
function unmetWait(step: Step | undefined, error: BridgeError) {
	return (
		step?.op === "wait" &&
		error.details.error.class === "timeout" &&
		error.message.startsWith("waiting for ")
	);
}

function output(
	lines: string[],
	completed: number,
	skipped: number,
	error?: BridgeError,
	phase = "",
	step?: Step,
) {
	const info = error && { ...error.details.error };
	if (info && unmetWait(step, error))
		info.hint =
			step?.op === "wait" &&
			step.kind === "text" &&
			step.value.startsWith("text:")
				? `Condition not met. ${WAIT_USAGE}`
				: "Condition not met. Earlier steps stand; do not repeat them.";
	else if (info?.class === "bad_args" && step)
		info.hint = `use ${usage(step.op)}`;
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
	showPage: boolean,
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
			add(await batch.observe(step, { showPage }));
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
			const logs = await send<{
				records: unknown[];
				recent?: unknown[];
				note?: string;
			}>(step.op === "network" ? "page.network.list" : "page.console.list", {
				...(step.op === "network" && {
					query: step.value || undefined,
					since: step.since ? "action" : undefined,
					...(waitForAction && { waitForAction }),
				}),
			});
			// A guessed URL filter often misses. The latest requests settle it.
			if (logs.recent) add("(no match); latest requests:");
			add(logsText(step.op, logs.recent ?? logs.records, logs.note, 4000));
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
	const { bridge, config, target, outcome } = session;
	const lines: string[] = [];
	let completed = 0;
	let skipped = 0;
	let phase = "";
	let step: Step | undefined;
	let waitForNetwork = false;
	let acted = false;
	const budget = AbortSignal.timeout(BATCH_MS);
	const signal = session.signal
		? AbortSignal.any([session.signal, budget])
		: budget;
	const batch = createBatch(session, signal, lines);
	const { add } = batch;
	try {
		const steps = plan(input, config.tools);
		const blocked = steps.findIndex(({ op }) => gestures.has(op));
		if (outcome.unconfirmed && config.tools.chrome_see.enabled && blocked >= 0)
			throw new BridgeError(
				"bad_args",
				`step ${blocked + 1}: the last ${outcome.unconfirmed} may have taken effect. Send ["read"] or another check in its own call first. No steps ran.`,
				"not_executed",
			);
		if (signal.aborted) throw new BridgeError("aborted", "cancelled");
		await bridge.start();
		if (!(await bridge.waitForFirstPoll()).connected)
			throw new BridgeError("extension_missing", "check /chrome status");
		for (let i = 0; i < steps.length; i++) {
			step = steps[i];
			if (!step) throw new Error("missing step");
			const next = steps[i + 1];
			const feedback = await execute(
				batch,
				step,
				next,
				waitForNetwork,
				acted && !next,
			);
			if (evidence.has(step.op)) outcome.unconfirmed = undefined;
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
			acted ||= pageChanging.has(step.op);
			if (
				!next &&
				config.tools.chrome_see.enabled &&
				(step.op === "use" ||
					step.op === "go" ||
					(step.op === "open" && step.value))
			) {
				phase = "navigation preview ";
				add(await batch.observe({ op: "read", value: "" }, { preview: true }));
			}
			if (!feedback) continue;
			if (feedback.adopted !== undefined) target.set(feedback.adopted);
			for (const tab of feedback.opened ?? []) add(`opened ${tabLine(tab)}`);
			add(feedback.note);
			const replacement = step.op === "type" && step.replace && !step.key;
			if (replacement) {
				const state = feedback.fieldMatches
					? "value set as given"
					: feedback.fieldMatches === false
						? "field holds a different value than given"
						: feedback.fieldChanged === undefined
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
					await batch.observe(next, {
						inline: feedback.snapshot,
						waitForText: feedback.textChanged === false,
						showPage: i + 2 === steps.length,
					}),
				);
				i++;
				completed++;
			} else if (next?.op === "tabs") {
				// Discovery already waited, so this can include the late result.
				if (feedback.changed?.lines?.length) add(delta(feedback.changed));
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
		if (
			unmetWait(step, failure) &&
			!signal.aborted &&
			config.tools.chrome_see.enabled
		) {
			try {
				add(await batch.pageNow());
			} catch (cause) {
				add(
					`page unavailable: ${cause instanceof Error ? cause.message : String(cause)}`,
				);
			}
		}
		return output(lines, completed, skipped, failure, phase, step);
	}
}
