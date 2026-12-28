import type { Bridge } from "../../bridge/index.ts";
import type { ResolvedConfig } from "../../config/index.ts";
import { logsText, type Snapshot } from "../../format/index.ts";
import { saveScreenshots } from "../../fs/index.ts";
import {
	type ActionName,
	BridgeError,
	DEFAULT_COMMAND_TIMEOUT_MS,
	ERROR_HINTS,
} from "../../protocol/index.ts";
import { expectResponse, type Feedback, interact } from "./interaction.ts";
import { observations } from "./observe.ts";
import { clip, delta, json, notices, observation } from "./page.ts";
import type { Refs } from "./refs.ts";
import { BATCH_MS, plan, type Step, usage } from "./steps.ts";
import { tabLine, tabs } from "./tabs.ts";

/** 本会话的自动化 target 标签 id。`/chrome status` 读它，打开、切换和关闭标签时改它。 */
export interface SessionTarget {
	get(): number | undefined;
	set(id: number): void;
	clear(): void;
}

/** 回执丢失或输入已发出但观察失败时保留，阻止直接重放。 */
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
	/** The model accepts images, so a screenshot can go straight to it. */
	images?: boolean;
	signal?: AbortSignal;
}

// Replaying one of these can submit twice.
const gestures: ReadonlySet<Step["op"]> = new Set([
	"click",
	"type",
	"key",
	"drag",
	"upload",
	"dialog",
]);
const gestureActions: ReadonlySet<ActionName> = new Set([
	"page.click",
	"page.type",
	"page.key",
	"page.drag",
	"page.upload",
	"page.dialog",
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

/** What the companion adds to any result. */
interface Asides {
	/** The page waits for an answer. The step itself was carried out. */
	dialog?: { type: string; message: string };
	/** Dialogs with a single way out, already accepted. */
	notices?: string[];
	downloads?: string[];
}

/** A step that ran into a question. Its result comes with the answer. */
class Interrupted extends Error {}

type Image = { type: "image"; data: string; mimeType: string };
/** More tiles than this cost more than they show. The files hold the rest. */
const MAX_IMAGES = 4;

function createBatch(
	session: Session,
	signal: AbortSignal,
	lines: string[],
	images: Image[],
) {
	const {
		bridge,
		sessionKey,
		refs,
		config: { output: limits },
	} = session;
	let arrived = false;
	function add(text?: string) {
		if (text) lines.push(text);
	}
	async function send<T>(
		action: ActionName,
		params: Record<string, unknown> = {},
		timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
	): Promise<T> {
		if (signal.aborted)
			throw new BridgeError("aborted", `stopped before ${action}`);
		try {
			const result = refs.shorten(
				(await bridge.send(
					action,
					{ ...refs.expand(params), sessionKey },
					{ timeoutMs, signal },
				)) as T,
			);
			const asides = (result ?? {}) as Asides;
			for (const line of asides.notices ?? []) add(clip(line, 600));
			for (const line of asides.downloads ?? []) add(line);
			if (asides.dialog) {
				const { type, message } = asides.dialog;
				const question = `${type}: ${clip(message, 600)}`;
				if (action === "page.snapshot" || action === "page.inspect")
					throw new BridgeError("dialog_open", question);
				throw new Interrupted(question);
			}
			return result;
		} catch (error) {
			if (
				gestureActions.has(action) &&
				error instanceof BridgeError &&
				error.details.error.execution === "unknown"
			)
				session.outcome.unconfirmed = `the last ${action.slice("page.".length)} may have taken effect`;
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
		add,
		show(data: string, format: "png" | "jpeg") {
			if (session.images && images.length < MAX_IMAGES)
				images.push({ type: "image", data, mimeType: `image/${format}` });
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

interface Check {
	at: number;
	outcome: Outcome;
	/** 本批执行的输入。恢复上次调用时不再发出动作。 */
	action?: string;
}

function output(
	lines: string[],
	completed: number,
	skipped: number,
	check: Check | undefined,
	images: Image[],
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
		const where = phase
			? phase
			: info.class === "bad_args" && !completed && !skipped
				? ""
				: `step ${completed + skipped + 1} `;
		failure.push(`${where}${info.class}: ${clip(info.message, 1200)}`);
		if (info.hint) failure.push(info.hint);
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
	// 检查实际进入返回内容后才能放行。被后续步骤挤掉的读取对模型不可见。
	const firstVisible = lines.length - blocks.length;
	const lostCheck = check && (check.at < firstVisible || remaining < -1);
	if (check) {
		if (lostCheck && check.action)
			check.outcome.unconfirmed ??= `${check.action} ran; its result was omitted`;
		else if (!lostCheck && !check.action) check.outcome.unconfirmed = undefined;
	}
	const truncated = firstVisible > 0 || remaining < -1;
	const text =
		[
			header,
			lostCheck
				? "[truncated; check separately]"
				: truncated
					? "[output truncated]"
					: "",
			...blocks,
		]
			.filter(Boolean)
			.join("\n") || "ok";
	return {
		content: [{ type: "text", text }, ...images] as [
			{ type: "text"; text: string },
			...Image[],
		],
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
		case "dialog": {
			const { value, ...feedback } = await send<Feedback & { value?: unknown }>(
				"page.dialog",
				{ answer: step.value },
				config.timing.navigateTimeoutMs + DEFAULT_COMMAND_TIMEOUT_MS,
			);
			if (value !== undefined) add(json(value, limits.evalChars));
			batch.arrive();
			const { adopted, opened, note, changed } = feedback;
			if (!next && adopted === undefined && config.tools.chrome_see.enabled)
				add(
					changed?.lines?.length || changed?.text
						? delta(changed)
						: await batch.pageNow(),
				);
			return { adopted, opened, note };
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
			for (const { data } of images)
				batch.show(data, format ?? config.screenshot.format);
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
	const images: Image[] = [];
	let completed = 0;
	let skipped = 0;
	let phase = "";
	let step: Step | undefined;
	let waitForNetwork = false;
	let acted = false;
	/** The last step is done; only looking at its result is left. */
	let finished = false;
	// 紧接输入的读取还没完成，失败时只有这一步需要保护。
	let inputToVerify: Step["op"] | undefined;
	// 已完成的检查也可能在整批裁剪时丢失。
	let lastCheck: Check | undefined;
	const budget = AbortSignal.timeout(BATCH_MS);
	const signal = session.signal
		? AbortSignal.any([session.signal, budget])
		: budget;
	const batch = createBatch(session, signal, lines, images);
	const { add } = batch;
	function observed(at: number) {
		if (
			lines.length > at &&
			(inputToVerify || lastCheck || outcome.unconfirmed)
		)
			lastCheck = { at, outcome, action: inputToVerify ?? lastCheck?.action };
		inputToVerify = undefined;
	}
	function failedCheck() {
		if (!inputToVerify || !config.tools.chrome_see.enabled) return;
		outcome.unconfirmed = `${inputToVerify} ran; its result was not verified`;
		add(
			`${inputToVerify} ran; check the page before further input. Do not repeat the action.`,
		);
	}
	try {
		const steps = plan(input, config.tools);
		// Answering a dialog is the only way to see the page again.
		const blocked = steps.findIndex(
			({ op }) => gestures.has(op) && op !== "dialog",
		);
		if (outcome.unconfirmed && config.tools.chrome_see.enabled && blocked >= 0)
			throw new BridgeError(
				"bad_args",
				`step ${blocked + 1}: ${outcome.unconfirmed}. Send ["read"] or another check in its own call first. No steps ran.`,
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
			// 只把紧接输入的观察失败归到该输入。后续独立步骤不能误触发保护。
			const observing = evidence.has(step.op);
			if (!observing) inputToVerify = undefined;
			const before = lines.length;
			finished = false;
			let feedback: Awaited<ReturnType<typeof execute>> | null = null;
			let question: string | undefined;
			try {
				feedback = await execute(
					batch,
					step,
					next,
					waitForNetwork,
					(acted && !next) || (!!outcome.unconfirmed && !lastCheck),
				);
			} catch (error) {
				if (error instanceof Interrupted) question = error.message;
				// The caller asked to look next. Do that instead of costing a turn.
				else if (
					error instanceof BridgeError &&
					unmetWait(step, error) &&
					next &&
					!signal.aborted &&
					steps.slice(i + 1).every(({ op }) => looking.has(op))
				) {
					skipped++;
					add(`step ${i + 1} not met: ${clip(error.message, 200)}`);
					continue;
				} else throw error;
			}
			if (observing) observed(before);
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
			finished = !next;
			if (gestures.has(step.op)) {
				inputToVerify = step.op;
				lastCheck = undefined;
			}
			acted ||= pageChanging.has(step.op);
			if (question) {
				if (!next) add(`${question}\n${ERROR_HINTS.dialog_open}`);
				continue;
			}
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
			const answered = !!(feedback.notices ?? feedback.downloads);
			if (
				feedback.option !== undefined &&
				(next || !feedback.changed?.lines?.length)
			)
				add(`step ${i + 1}: selected "${feedback.option}"`);
			if (step.op === "type" && feedback.focused === false)
				add(`step ${i + 1}: no text field had the focus; the text may be lost`);
			const replacement =
				step.op === "type" &&
				feedback.focused !== false &&
				step.replace &&
				!step.key &&
				feedback.option === undefined;
			if (step.op === "type" && !step.replace) {
				if (feedback.fieldMatches) add(`step ${i + 1}: value set as given`);
				else if (feedback.fieldMatches === false)
					add(
						`step ${i + 1}: added to the text already there; ["type",target,text,true] replaces it`,
					);
			}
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
			const start = lines.length;
			if (feedback.snapshotError) {
				if (feedback.changed) add(delta(feedback.changed));
				if (observation(next))
					throw new BridgeError("page_error", feedback.snapshotError);
				add(`diff unavailable: ${feedback.snapshotError}`);
				if (!next) failedCheck();
			} else if (
				config.tools.chrome_see.enabled &&
				expectResponse(step) &&
				feedback.snapshot &&
				!feedback.adopted &&
				(!next || (next.op === "read" && !next.value))
			) {
				if (!next) phase = "action feedback ";
				const { changed } = feedback;
				const quiet = !changed?.lines?.length && !changed?.text;
				// A dialog or a download was the response. Nothing else to wait for.
				if (!next && answered && quiet) continue;
				add(
					!next && feedback.navigated
						? await batch.pageNow(feedback.snapshot.tabId)
						: await batch.afterAction(
								feedback.snapshot,
								feedback.changed,
								step.op !== "click",
								!!next,
								add,
							),
				);
				if (next) {
					observed(start);
					i++;
					completed++;
				}
			} else if (observation(next) && feedback.snapshot) {
				if (next.op !== "changes" && next.value && expectResponse(step)) {
					const lines = notices(feedback.changed, feedback.snapshot);
					if (lines?.length && feedback.changed)
						add(delta({ ...feedback.changed, lines, text: undefined }));
				}
				add(
					await batch.observe(next, {
						inline: feedback.snapshot,
						waitForText: feedback.textChanged === false,
						showPage: i + 2 === steps.length,
					}),
				);
				observed(start);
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
				add(await batch.pageNow(feedback.adopted));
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
		return output(lines, completed, skipped, lastCheck, images);
	} catch (error) {
		const failure = budget.aborted
			? new BridgeError("timeout", "batch deadline", "unknown")
			: error instanceof BridgeError
				? error
				: new BridgeError(
						"page_error",
						error instanceof Error ? error.message : String(error),
					);
		if (failure.details.error.class === "dialog_open") {
			// The question is the response. It needs an answer, not another check.
			if (!finished)
				return output(
					lines,
					completed,
					skipped,
					lastCheck,
					images,
					failure,
					"",
					step,
				);
			add(`${failure.message}\n${ERROR_HINTS.dialog_open}`);
			return output(lines, completed, skipped, lastCheck, images);
		}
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
		failedCheck();
		return output(
			lines,
			completed,
			skipped,
			lastCheck,
			images,
			failure,
			phase,
			step,
		);
	}
}
