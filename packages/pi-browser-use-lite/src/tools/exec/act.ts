/**
 * `chrome_act`：把 action 翻成动作与 params，调桥，把结果翻成判定行、变更行与可选快照。
 * `batch` 在这里递归执行，用的是同一份翻法。
 */

import {
	changedLine,
	evalText,
	openedLine,
	snapshotText,
	valueText,
} from "../../format/index.ts";
import type { ActionName } from "../../protocol/index.ts";
import { classify, errorInfo } from "../errors.ts";
import { okResult, type ToolResult } from "../result.ts";
import {
	call,
	changedOf,
	DEFAULT_TIMEOUT_MS,
	ExecError,
	navigateTimeoutMs,
	openedOf,
	type RunContext,
	tabParams,
	targetIdOf,
} from "./common.ts";
import { snapshotOf } from "./see.ts";

/** `batch` 的步数上限。SPEC-0001 非功能：50 步。 */
export const MAX_BATCH_STEPS = 50;

/** `wait` 的默认上限。SPEC-0001 非功能：15 秒。 */
export const DEFAULT_WAIT_MS = 15_000;

/** `chrome_act` 的参数。字段名按 SPEC-0001 的动作表。 */
export interface ActParams {
	action: string;
	tab?: string;
	see?: "refs" | "text" | "changes" | "full";
	[key: string]: unknown;
}

/** `batch` 的一步。`args` 与顶层调用的参数同名。 */
interface BatchStep {
	action: string;
	optional?: boolean;
	args?: Record<string, unknown>;
}

/** 一步的动作计划：发哪条命令、带什么参数、判定行怎么写、超时多少。 */
interface ActPlan {
	command: ActionName;
	params: Record<string, unknown>;
	line: string;
	timeoutMs: number;
	ref?: string;
	/** 成功后把应答里的 `id` 记成本会话的 target。 */
	recordsTarget?: boolean;
}

export async function runAct(
	ctx: RunContext,
	params: ActParams,
	timeoutMs?: number,
): Promise<ToolResult> {
	if (params.action === "batch") return runBatch(ctx, params, timeoutMs);
	const plan = await planOf(ctx, params, timeoutMs);
	const result = await call(ctx, plan.command, plan.params, plan.timeoutMs);
	if (plan.recordsTarget) {
		const id = targetIdOf(result);
		if (id !== undefined) ctx.deps.target.set(id);
	}
	const lines = [plan.line];
	const changed = changedOf(result);
	if (changed !== undefined) lines.push(changedLine(changed));
	const opened = openedOf(result);
	if (opened.length > 0) lines.push(openedLine(opened));
	const value = resultValue(result);
	let evalTruncated = false;
	if (value !== undefined) {
		if (params.action === "eval") {
			const formatted = evalText(value, ctx.deps.config.output.evalChars);
			lines.push(formatted.text);
			evalTruncated = formatted.truncated;
		} else {
			lines.push(valueText(value));
		}
	}
	const note = noteOf(result);
	if (note !== undefined) lines.push(note);
	const details: Record<string, unknown> = {
		ok: true,
		action: params.action,
	};
	if (changed !== undefined) details.changed = changed;
	if (opened.length > 0) details.opened = opened;
	if (value !== undefined) details.value = value;
	if (evalTruncated) details.truncated = true;
	if (plan.ref !== undefined) details.ref = plan.ref;
	await appendSnapshot(ctx, lines, details, params);
	return okResult(lines.join("\n"), details);
}

/** 逐个跑 `steps`。步数与嵌套在发任何命令之前就报错。某步失败且没 `optional` 时停下。 */
async function runBatch(
	ctx: RunContext,
	params: ActParams,
	timeoutMs?: number,
): Promise<ToolResult> {
	const steps = (params.steps ?? []) as BatchStep[];
	if (steps.length > MAX_BATCH_STEPS)
		throw new ExecError(
			errorInfo(
				"bad_args",
				`batch takes at most ${MAX_BATCH_STEPS} steps, got ${steps.length}`,
			),
		);
	// schema 已经挡掉嵌套，这里再挡一次：工具参数来自模型，schema 校验与执行器之间的缝不该靠 schema 守。
	const nested = steps.findIndex((step) => step.action === "batch");
	if (nested >= 0)
		throw new ExecError(
			errorInfo(
				"bad_args",
				`step ${nested + 1} of ${steps.length} cannot be a batch step`,
			),
		);

	const deadline = Date.now() + (timeoutMs ?? DEFAULT_TIMEOUT_MS);
	const done: string[] = [];
	let failed = 0;
	for (const [index, step] of steps.entries()) {
		const remaining = deadline - Date.now();
		const where = `step ${index + 1} of ${steps.length}`;
		if (remaining <= 0)
			throw new ExecError(
				errorInfo("timeout", `batch ran out of its budget at ${where}`),
				done.join("\n"),
			);
		try {
			const result = await runAct(
				ctx,
				{ ...stepArgs(step, params.tab), action: step.action },
				remaining,
			);
			done.push(textOf(result));
		} catch (cause) {
			const info = cause instanceof ExecError ? cause.info : classify(cause);
			if (step.optional === true) {
				failed += 1;
				done.push(`${where} skipped: ${info.class}: ${info.message}`);
				continue;
			}
			throw new ExecError(
				{ ...info, message: `${where} failed: ${info.message}` },
				done.join("\n"),
			);
		}
	}
	const lines = [`ok: batch ${steps.length} steps`, ...done];
	const details: Record<string, unknown> = {
		ok: true,
		action: "batch",
		steps: steps.length,
		failed,
	};
	await appendSnapshot(ctx, lines, details, params);
	return okResult(lines.join("\n"), details);
}

/**
 * 一步的参数。子步骤没写 `tab` 时用顶层的：整批常常只打一个标签，
 * 每步抄一遍 `args.tab` 是纯噪声；写了就按子步骤的来。
 */
function stepArgs(
	step: BatchStep,
	tab: string | undefined,
): Record<string, unknown> {
	const args = step.args ?? {};
	if (tab === undefined || args.tab !== undefined) return args;
	return { ...args, tab };
}

/** 动作之后附一次快照。单动作与 `batch` 共用这一份：正文顺序与 details 形状都只有一处。 */
async function appendSnapshot(
	ctx: RunContext,
	lines: string[],
	details: Record<string, unknown>,
	params: ActParams,
): Promise<void> {
	if (params.see === undefined) return;
	const snapshot = await snapshotOf(ctx, { mode: params.see, tab: params.tab });
	lines.push("", snapshotText(snapshot));
	details.snapshot = { mode: params.see };
}

/** 一个动作的翻法。定位方式、超时与 target 记录都在这里定。 */
async function planOf(
	ctx: RunContext,
	params: ActParams,
	timeoutMs?: number,
): Promise<ActPlan> {
	const limit = timeoutMs ?? DEFAULT_TIMEOUT_MS;
	// batch 的分步会传剩余预算，顶层调用不传。有预算时导航与等待都不许越过它。
	const budget = timeoutMs;
	const tab = await tabParams(ctx, params.tab, limit);
	const config = ctx.deps.config;
	switch (params.action) {
		case "navigate": {
			// 扩展等加载用配置的导航超时；宿主的 send 超时比它多 2 秒当保险。整批的预算比这两个都短时按预算来。
			const loadMs = withinBudget(config.timing.navigateTimeoutMs, budget);
			return {
				command: "page.navigate",
				params: {
					...tab,
					url: params.url,
					initScript: params.init_script,
					timeoutMs: loadMs,
				},
				line: `ok: navigate ${String(params.url)}`,
				timeoutMs: withinBudget(navigateTimeoutMs(config), budget),
				recordsTarget: true,
			};
		}
		case "click":
		case "hover": {
			const locator = locatorOf(params);
			return {
				command: params.action === "click" ? "page.click" : "page.hover",
				params: { ...tab, ...locator.params },
				line: `ok: ${params.action} ${locator.label}`,
				timeoutMs: limit,
				ref: locator.ref,
			};
		}
		case "type":
			return {
				command: "page.type",
				params: {
					...tab,
					text: params.text ?? "",
					replace: params.replace === true,
					press: params.press,
				},
				line: `ok: type ${JSON.stringify(params.text ?? "")}`,
				timeoutMs: limit,
			};
		case "fill":
			return {
				command: "page.fill",
				params: { ...tab, fields: params.fields },
				line: `ok: fill ${(params.fields as unknown[] | undefined)?.length ?? 0} fields`,
				timeoutMs: limit,
			};
		case "press":
			return {
				command: "page.key",
				params: { ...tab, key: params.key },
				line: `ok: press ${String(params.key)}`,
				timeoutMs: limit,
			};
		case "drag":
			return {
				command: "page.drag",
				params: {
					...tab,
					from: pointOf(params, "from_"),
					to: pointOf(params, "to_"),
					steps: config.input.dragSteps,
				},
				line: `ok: drag ${pointText(params, "from_")} -> ${pointText(params, "to_")}`,
				timeoutMs: limit,
			};
		case "scroll":
			return {
				command: "page.scroll",
				params: {
					...tab,
					dx: params.dx ?? 0,
					dy: params.dy ?? 0,
					steps: config.input.scrollSteps,
				},
				line: `ok: scroll ${formatDelta(params)}`,
				timeoutMs: limit,
			};
		case "upload":
			return {
				command: "page.upload",
				params: { ...tab, paths: params.paths, timeoutMs: limit },
				line: `ok: upload ${(params.paths as unknown[] | undefined)?.length ?? 0} files`,
				timeoutMs: limit,
			};
		case "eval":
			return {
				command: "page.evaluate",
				params: { ...tab, js: params.js },
				line: "ok: eval",
				timeoutMs: limit,
			};
		case "wait": {
			const waitMs =
				typeof params.timeout_ms === "number"
					? params.timeout_ms
					: DEFAULT_WAIT_MS;
			return {
				command: "page.waitFor",
				params: {
					...tab,
					kind: params.kind,
					value: params.value,
					// kind 与 value 不变，只有等待上限跟着整批的剩余预算走。
					timeoutMs: withinBudget(waitMs, budget),
				},
				line: `ok: wait ${String(params.kind)}=${String(params.value)}`,
				timeoutMs: Math.min(
					Math.max(limit, waitMs + 2_000),
					budget ?? Number.POSITIVE_INFINITY,
				),
			};
		}
		default:
			throw new ExecError(
				errorInfo("bad_args", `unknown action: ${params.action}`),
			);
	}
}

/** 有整批预算时取剩余预算与原有值的较小者；没有预算就是原有值。 */
function withinBudget(original: number, budget: number | undefined): number {
	return budget === undefined ? original : Math.min(original, budget);
}

/** 一次调用的定位方式：`ref`、`selector` 或 `x`+`y`。缺了就报 `bad_args`。 */
function locatorOf(params: ActParams): {
	params: Record<string, unknown>;
	label: string;
	ref?: string;
} {
	if (typeof params.ref === "string" && params.ref !== "")
		return {
			params: { ref: params.ref },
			label: `ref=${params.ref}`,
			ref: params.ref,
		};
	if (typeof params.selector === "string" && params.selector !== "")
		return {
			params: { selector: params.selector },
			label: `selector=${params.selector}`,
		};
	if (typeof params.x === "number" && typeof params.y === "number")
		return {
			params: { x: params.x, y: params.y },
			label: `x=${params.x} y=${params.y}`,
		};
	throw new ExecError(
		errorInfo("bad_args", `${params.action} needs ref, selector or x with y`),
	);
}

/** `from_*` 与 `to_*` 两组参数各成一个点。缺定位就报 `bad_args`。 */
function pointOf(
	params: ActParams,
	prefix: "from_" | "to_",
): Record<string, unknown> {
	if (typeof params[`${prefix}ref`] === "string")
		return { ref: params[`${prefix}ref`] };
	if (typeof params[`${prefix}selector`] === "string")
		return { selector: params[`${prefix}selector`] };
	if (
		typeof params[`${prefix}x`] === "number" &&
		typeof params[`${prefix}y`] === "number"
	)
		return { x: params[`${prefix}x`], y: params[`${prefix}y`] };
	throw new ExecError(
		errorInfo(
			"bad_args",
			`drag needs ${prefix}ref, ${prefix}selector or ${prefix}x with ${prefix}y`,
		),
	);
}

function pointText(params: ActParams, prefix: "from_" | "to_"): string {
	if (typeof params[`${prefix}ref`] === "string")
		return `ref=${params[`${prefix}ref`]}`;
	if (typeof params[`${prefix}selector`] === "string")
		return `selector=${params[`${prefix}selector`]}`;
	return `x=${params[`${prefix}x`]} y=${params[`${prefix}y`]}`;
}

function formatDelta(params: ActParams): string {
	const parts: string[] = [];
	if (typeof params.dy === "number" && params.dy !== 0)
		parts.push(`dy=${params.dy}`);
	if (typeof params.dx === "number" && params.dx !== 0)
		parts.push(`dx=${params.dx}`);
	return parts.length === 0 ? "dx=0 dy=0" : parts.join(" ");
}

/** 应答里的返回值：`{ value }` 或 `{ waitedMs }`。 */
function resultValue(result: unknown): unknown {
	if (typeof result !== "object" || result === null) return undefined;
	const record = result as { value?: unknown; waitedMs?: unknown };
	if (record.value !== undefined) return record.value;
	if (typeof record.waitedMs === "number") return `waited ${record.waitedMs}ms`;
	return undefined;
}

/** `page.evaluate` 省掉超长字段时给的一行提示。 */
function noteOf(result: unknown): string | undefined {
	if (typeof result !== "object" || result === null) return undefined;
	const record = result as { note?: unknown };
	return typeof record.note === "string" ? record.note : undefined;
}

/** 结果里的正文，用于 `batch` 汇总。 */
function textOf(result: ToolResult): string {
	const block = result.content[0];
	return block !== undefined && "text" in block ? block.text : "";
}
