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
import type { Refs } from "./refs.ts";
import { BATCH_MS, plan, type Step, usage } from "./steps.ts";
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
	refs: Refs;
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
/** Steps that only look. They stay useful after an unmet wait. */
const looking: ReadonlySet<Step["op"]> = new Set([...evidence, "tabs"]);
/** The browser returns as soon as the page is quiet; these are upper bounds. */
const ARRIVAL_SETTLE_MS = 4000;
/** One bridge serves every session. Long waits yield to the others. */
const WAIT_SLICE_MS = 2000;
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
		refs,
		config: { output: limits },
	} = session;
	let arrived = false;
	async function send<T>(
		action: ActionName,
		params: Record<string, unknown> = {},
		timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
	): Promise<T> {
		if (signal.aborted)
			throw new BridgeError("aborted", `stopped before ${action}`);
		try {
			return refs.shorten(
				(await bridge.send(
					action,
					{ ...refs.expand(params), sessionKey },
					{ timeoutMs, signal },
				)) as T,
			);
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
		/** The target shows a new page. Let its content load before reading. */
		arrive() {
			arrived = true;
		},
		get arrived() {
			return arrived;
		},
		...observations(
			(args) => {
				const settle = arrived && { settleMs: ARRIVAL_SETTLE_MS };
				arrived = false;
				return send<Snapshot>("page.snapshot", { ...args, ...settle });
			},
			limits,
			signal,
		),
		add(text?: string) {
			if (text) lines.push(text);
		},
	};
}
export type Batch = ReturnType<typeof createBatch>;

// A guessed selector or an old ref. The current controls settle it.
const LOST_TARGET = /matched no element|is stale; take a new snapshot/;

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
				? "Condition not met. The page text must contain it literally; drop the text: prefix."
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

const MAX_FAILED_BODIES = 2;
/** The reason for a failed request is in its body. Save the follow-up call. */
async function failedBodies({ send, add, session }: Batch, records: unknown[]) {
	const failed = (records as { id: string; status?: number }[]).filter(
		({ status }) => status !== undefined && status >= 400,
	);
	for (const { id } of failed.slice(-MAX_FAILED_BODIES)) {
		try {
			const { responseBody } = await send<{ responseBody?: string }>(
				"page.network.get",
				{ requestId: id },
			);
			if (responseBody?.trim()) add(`${id} body: ${clip(responseBody, 600)}`);
		} catch (error) {
			// The list itself succeeded. Say what is missing and keep it.
			if (session.signal?.aborted || !(error instanceof BridgeError))
				throw error;
			add(`${id} body unavailable: ${clip(error.message, 120)}`);
		}
	}
}

async function waitFor({ send }: Batch, step: Extract<Step, { op: "wait" }>) {
	const { kind, value } = step;
	const limit = step.timeout ?? 15000;
	if (kind === "idle") {
		await send("page.waitFor", { kind, value, timeoutMs: limit });
		return;
	}
	for (let left = limit; ; ) {
		const timeoutMs = Math.min(left, WAIT_SLICE_MS);
		try {
			await send("page.waitFor", { kind, value, timeoutMs }, timeoutMs + 2000);
			return;
		} catch (error) {
			if (!(error instanceof BridgeError) || !unmetWait(step, error))
				throw error;
			left -= timeoutMs;
			if (left <= 0)
				throw new BridgeError(
					"timeout",
					`waiting for ${kind} ${value} timed out after ${limit}ms`,
					error.details.error.execution,
				);
		}
	}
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
			await waitFor(batch, step);
			break;
		}
		case "eval": {
			const timeoutMs = step.timeout ?? DEFAULT_COMMAND_TIMEOUT_MS;
			const result = await send<{ value?: unknown; note?: string }>(
				"page.evaluate",
				{ js: step.value, timeoutMs },
				timeoutMs + 2000,
			);
			add(
				typeof result.value === "string"
					? clip(result.value, Math.min(limits.evalChars, 6000))
					: json(result.value, limits.evalChars),
			);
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
			const records = logs.recent ?? logs.records;
			add(logsText(step.op, records, logs.note, 4000));
			if (step.op === "network") await failedBodies(batch, records);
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
			let feedback: Awaited<ReturnType<typeof execute>>;
			try {
				feedback = await execute(
					batch,
					step,
					next,
					waitForNetwork,
					acted && !next,
				);
			} catch (error) {
				// The caller asked to look next. Do that instead of costing a turn.
				if (
					!(error instanceof BridgeError) ||
					!unmetWait(step, error) ||
					!next ||
					signal.aborted ||
					!steps.slice(i + 1).every(({ op }) => looking.has(op))
				)
					throw error;
				skipped++;
				add(`step ${i + 1} not met: ${clip(error.message, 200)}`);
				continue;
			}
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
			// A bare wait or tab list says little. Show what it was for.
			if (
				!next &&
				config.tools.chrome_see.enabled &&
				(step.op === "wait" || (step.op === "tabs" && batch.arrived))
			)
				add(await batch.pageNow());
			if (!feedback) continue;
			if (feedback.adopted !== undefined) {
				target.set(feedback.adopted);
				if (!feedback.snapshot) batch.arrive();
			}
			for (const tab of feedback.opened ?? []) add(`opened ${tabLine(tab)}`);
			add(feedback.note);
			const replacement = step.op === "type" && step.replace && !step.key;
			if (step.op === "type" && !step.replace && feedback.fieldMatches)
				add(`step ${i + 1}: value set as given`);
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
					!next && feedback.navigated
						? await batch.pageNow()
						: await batch.afterAction(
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
			} else if (
				!next &&
				feedback.adopted !== undefined &&
				config.tools.chrome_see.enabled
			) {
				phase = "action feedback ";
				add(await batch.pageNow());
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
			(unmetWait(step, failure) || LOST_TARGET.test(failure.message)) &&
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
