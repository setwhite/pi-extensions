/**
 * `chrome_act`：把 action 翻成动作与 params，调桥，把结果翻成判定行、变更行与可选快照。
 * `batch` 先检查所有步骤，再用单步的执行路径依次运行。
 */

import {
	changedLine,
	elementCandidatesText,
	errorText,
	fitJson,
	openedLine,
	type Snapshot,
	shortUrl,
	valueText,
} from "../../format/index.ts";
import {
	type ActionName,
	ERROR_HINTS,
	INPUT_HINTS,
} from "../../protocol/index.ts";
import { classify, errorInfo } from "../errors.ts";
import {
	CLIP_NOTE_RESERVE,
	CONTENT_LIMIT,
	okResult,
	type ToolResult,
} from "../result.ts";
import {
	DEFAULT_WAIT_MS,
	extraActField,
	MAX_BATCH_STEPS,
	WAIT_KINDS,
} from "../schema.ts";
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
import {
	appendObserve,
	type Observe,
	observeSnapshotRequest,
	parseObserve,
	snapshotOptions,
} from "./see.ts";

/** `chrome_act` 的参数。字段名按 SPEC-0001 的动作表。 */
export interface ActParams {
	action: string;
	tab?: string;
	see?: Observe;
	[key: string]: unknown;
}

interface BatchStep {
	params: ActParams;
	optional: boolean;
}

type Locator =
	| { ref: string }
	| { selector: string }
	| { label: string }
	| { x: number; y: number };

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
): Promise<ToolResult> {
	if (params.action === "batch") return runBatch(ctx, params);
	// 先查参数：解析 tab 与发命令都要过桥，注定失败的调用不该占一趟往返。
	assertArgs(params);
	return runOne(ctx, params);
}

async function runOne(
	ctx: RunContext,
	params: ActParams,
	showDiff = true,
): Promise<ToolResult> {
	const observe = parseObserve(params.see);
	const plan = await planOf(ctx, params);
	if (observe !== undefined && observe.selector === undefined)
		plan.params.snapshot = observeSnapshotRequest(ctx, observe);
	const result = await call(ctx, plan.command, plan.params, plan.timeoutMs);
	if (plan.recordsTarget) {
		const id = targetIdOf(result);
		if (id !== undefined) ctx.deps.target.set(id);
	}
	const response = isRecord(result) ? result : {};
	if (typeof response.adopted === "number")
		ctx.deps.target.set(response.adopted);
	const lines = [plan.line];
	if (
		params.action === "scroll" &&
		typeof response.deltaX === "number" &&
		typeof response.deltaY === "number"
	)
		lines[0] = `ok: scroll ${formatDelta(response.deltaX, response.deltaY)}`;
	const changed = changedOf(result);
	const snapshotChanges =
		isRecord(response) &&
		isRecord(response.snapshot) &&
		response.snapshot.changes !== undefined;
	if (changed && (changed.added || changed.removed || changed.updated)) {
		if (!snapshotChanges && observe?.mode !== "changes")
			lines.push(changedLine(changed));
		// 单步动作已经拿到变更行，直接给出新增元素的 ref，省掉一次 chrome_see。
		if (showDiff && params.see === undefined) {
			for (const line of changed.lines ?? []) lines.push(`  ${line}`);
		}
	}
	const opened = openedOf(result);
	if (opened.length > 0) lines.push(openedLine(opened));
	const value = resultValue(result);
	const note = noteOf(result);
	let evalTruncated = false;
	if (value !== undefined) {
		if (params.action === "eval") {
			const available =
				CONTENT_LIMIT -
				lines.join("\n").length -
				1 -
				(note === undefined ? 0 : note.length + 1) -
				(params.see === undefined ? 0 : CLIP_NOTE_RESERVE);
			const formatted = fitJson(
				value,
				Math.min(available, ctx.deps.config.output.evalChars),
			);
			lines.push(formatted.text);
			evalTruncated = formatted.truncated;
		} else {
			lines.push(valueText(value));
		}
	}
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
	await appendObserve(ctx, lines, details, {
		observe: params.see,
		tab: params.tab,
		response,
	});
	return okResult(lines.join("\n"), details);
}

/** 逐个跑 `steps`。步数、嵌套与每一步的参数都在发任何命令之前报错。某步失败且没 `optional` 时停下。 */
async function runBatch(
	ctx: RunContext,
	params: ActParams,
): Promise<ToolResult> {
	const steps = batchStepsOf(params);
	// 桥只在投递时开始执行计时。批量调用另有总期限，到期要撤回还在排队的步骤。
	const deadline = Date.now() + DEFAULT_TIMEOUT_MS;
	const budget = new AbortController();
	const timer = setTimeout(() => budget.abort(), DEFAULT_TIMEOUT_MS);
	const signal = ctx.signal
		? AbortSignal.any([ctx.signal, budget.signal])
		: budget.signal;
	try {
		return await runSteps({ ...ctx, deadline, signal }, params, steps);
	} catch (cause) {
		if (budget.signal.aborted) {
			const info = cause instanceof ExecError ? cause.info : classify(cause);
			throw new ExecError(
				{
					...info,
					class: "timeout",
					message: `batch ran out of its budget: ${info.message}`,
				},
				cause instanceof ExecError ? cause.extra : undefined,
			);
		}
		throw cause;
	} finally {
		clearTimeout(timer);
	}
}

async function runSteps(
	batch: RunContext & { deadline: number },
	params: ActParams,
	steps: BatchStep[],
): Promise<ToolResult> {
	const { deadline } = batch;
	const done: string[] = [];
	let truncated = false;
	let completed = 0;
	let skipped = 0;
	function outputAfter(header: string) {
		let remaining = CONTENT_LIMIT - header.length - CLIP_NOTE_RESERVE;
		const lines: string[] = [];
		for (const [index, text] of done.entries()) {
			// 只收完整步骤，不能让信封截断把 eval 的 JSON 切成两半。
			if (text.length + 1 > remaining) {
				truncated = true;
				lines.push(`[truncated: ${done.length - index} step results omitted]`);
				break;
			}
			remaining -= text.length + 1;
			lines.push(text);
		}
		return lines.join("\n");
	}
	function failure(
		info: ReturnType<typeof errorInfo>,
		detail?: string,
		progressLine?: string,
	) {
		const summary = [progressLine, detail].filter(
			(part): part is string => part !== undefined && part !== "",
		);
		const header =
			summary.length === 0
				? errorText(info)
				: `${errorText(info)}\n${summary.join("\n")}`;
		const progress = outputAfter(header);
		const extra = [progressLine, progress, detail]
			.filter((part): part is string => part !== undefined && part !== "")
			.join("\n");
		return new ExecError(info, extra === "" ? undefined : extra);
	}
	for (const [index, step] of steps.entries()) {
		const remaining = deadline - Date.now();
		const where = `step ${index + 1} of ${steps.length}`;
		const progressLine = `completed: ${completed}/${steps.length}; failed: step ${index + 1}`;
		if (remaining <= 0)
			throw failure(
				errorInfo("timeout", `batch ran out of its budget at ${where}`),
				undefined,
				progressLine,
			);
		try {
			const result = await runOne(batch, step.params, false);
			done.push(textOf(result));
			completed += 1;
			if (result.details?.truncated) truncated = true;
		} catch (cause) {
			const info = cause instanceof ExecError ? cause.info : classify(cause);
			const detail = cause instanceof ExecError ? cause.extra : undefined;
			if (
				step.optional === true &&
				info.execution !== "unknown" &&
				!batch.signal?.aborted
			) {
				skipped += 1;
				done.push(
					[
						`${where} skipped: ${info.class}: ${info.message}`,
						...(info.hint === "" ? [] : [`  hint: ${info.hint}`]),
						...(detail === undefined ? [] : [detail]),
					].join("\n"),
				);
				continue;
			}
			throw failure(
				{ ...info, message: `${where} failed: ${info.message}` },
				detail,
				progressLine,
			);
		}
	}
	const header =
		skipped === 0
			? `ok: batch ${steps.length} steps`
			: `ok: batch ${steps.length} steps\ncompleted: ${completed}/${steps.length}; skipped: ${skipped}`;
	const lines = [header, outputAfter(header)];
	const details: Record<string, unknown> = {
		ok: true,
		action: "batch",
		steps: steps.length,
		completed,
		skipped,
	};
	if (truncated) details.truncated = true;
	await appendObserve(batch, lines, details, {
		observe: params.see,
		tab: params.tab,
	});
	return okResult(lines.join("\n"), details);
}

/**
 * `batch` 的步骤。形状、步数上限、嵌套与每一步的参数都在发任何命令之前查完：
 * 一批里第 3 步写错时，前两步也不动浏览器。
 */
function batchStepsOf(params: ActParams): BatchStep[] {
	assertTabParam(params.tab);
	assertFields(params);
	if (!Array.isArray(params.steps) || params.steps.length === 0)
		throw badArgs("batch needs a non-empty steps array");
	const steps: unknown[] = params.steps;
	if (steps.length > MAX_BATCH_STEPS)
		throw badArgs(
			`batch takes at most ${MAX_BATCH_STEPS} steps, got ${steps.length}`,
		);
	return steps.map((step, index) => {
		const where = `step ${index + 1} of ${steps.length}`;
		if (!isRecord(step) || typeof step.action !== "string")
			throw badArgs(`${where} needs an action`);
		if (step.action === "batch")
			throw badArgs(`${where} cannot be a batch step`);

		const { optional, action, ...fields } = step;
		const input = { ...fields, action } as ActParams;
		try {
			if (optional !== undefined && typeof optional !== "boolean")
				throw badArgs("optional must be a boolean");
			assertArgs(input);
			if (!input.tab?.trim() && params.tab !== undefined)
				input.tab = params.tab;
		} catch (cause) {
			if (!(cause instanceof ExecError)) throw cause;
			throw new ExecError({
				...cause.info,
				message: `${where}: ${cause.info.message}`,
			});
		}
		return { params: input, optional: optional === true };
	});
}

function assertFields(params: ActParams): void {
	const unexpected = extraActField(params.action, params);
	if (unexpected === undefined) return;
	const { action } = params;
	const hint =
		action === "fill" || action === "type" || action === "press"
			? INPUT_HINTS[action]
			: undefined;
	throw badArgs(`${action} does not take ${unexpected}`, hint);
}

/** 参数失败的构造点。类别与 hint 走同一条路，信封形状与其它失败一致。 */
function badArgs(message: string, hint = ERROR_HINTS.bad_args): ExecError {
	return new ExecError({ class: "bad_args", message, hint });
}

/**
 * 一次调用的必填参数与互斥参数。发任何命令之前先跑：解析 tab 与发命令都要过桥，
 * 参数不对就地报 `bad_args`，不白占一趟往返。
 * `batch` 的子步骤走同一个函数，所以这里只管单个动作。
 */
function assertArgs(params: ActParams): void {
	assertTabParam(params.tab);
	assertFields(params);
	parseObserve(params.see);
	switch (params.action) {
		case "navigate":
			requiredText(params.url, "navigate url");
			return;
		case "click":
		case "hover":
			targetOf(params, params.action);
			return;
		case "type":
			if (params.text !== undefined && typeof params.text !== "string")
				throw badArgs("type text must be a string");
			// 单个空格是空格键，所以只按空串挡。
			if (params.key !== undefined && !nonEmpty(params.key))
				throw badArgs("type key must be a non-empty string");
			if (params.text === undefined && params.key === undefined)
				throw badArgs("type needs text or key", INPUT_HINTS.type);
			optionalTargetOf(params, "type");
			return;
		case "fill":
			targetOf(params, "fill");
			if (typeof params.value !== "string")
				throw badArgs("fill value must be a string", INPUT_HINTS.fill);
			return;
		case "press":
			// 单个空格就是空格键，不能按 trim 后的空串挡掉。
			if (!nonEmpty(params.key))
				throw badArgs("press key must be a non-empty string");
			optionalTargetOf(params, "press");
			return;
		case "drag":
			targetOf(params.from, "drag from");
			targetOf(params.to, "drag to");
			return;
		case "scroll":
			rejectCoordinateTarget(params, "scroll");
			optionalTargetOf(params, "scroll");
			optionalNumber(params.dx, "scroll dx");
			optionalNumber(params.dy, "scroll dy");
			return;
		case "upload": {
			rejectCoordinateTarget(params, "upload");
			optionalTargetOf(params, "upload");
			const paths = params.paths;
			if (!Array.isArray(paths) || paths.length === 0)
				throw badArgs("upload needs a non-empty paths array");
			for (const [index, path] of paths.entries())
				requiredText(path, `upload path ${index + 1}`);
			return;
		}
		case "eval":
			requiredText(params.js, "eval js");
			optionalInteger(params.timeout, "eval timeout");
			return;
		case "wait":
			if (!WAIT_KINDS.some((kind) => kind === params.kind))
				throw badArgs(
					`wait kind must be one of ${WAIT_KINDS.join(", ")}, got ${String(params.kind)}`,
				);
			// 等待一段空白正文是合法的，所以不按 trim 判空。
			if (!nonEmpty(params.value))
				throw badArgs("wait value must be a non-empty string");
			optionalInteger(params.timeout, "wait timeout");
			return;
		default:
			throw unknownAction(params.action);
	}
}

function assertTabParam(tab: unknown): void {
	if (tab !== undefined && typeof tab !== "string")
		throw badArgs("tab must be a string");
}

/** scroll/upload 只接受元素定位，坐标与 dx/dy 不是一回事。 */
function rejectCoordinateTarget(input: ActParams, where: string): void {
	if (input.x !== undefined || input.y !== undefined)
		throw badArgs(`${where} takes ref or selector, not x/y`);
	if (input.label !== undefined)
		throw badArgs(`${where} takes ref or selector, not label`);
}

/** 必填的非空字符串。`url`、`js`、路径这类值只有空白等于没写。 */
function requiredText(value: unknown, name: string): string {
	if (typeof value !== "string" || value.trim() === "")
		throw badArgs(`${name} must be a non-empty string`);
	return value;
}

/** 给了就必须是正整数。扩展对 `timeout` 的要求同此。 */
function optionalInteger(value: unknown, name: string): void {
	if (value === undefined) return;
	if (typeof value !== "number" || !Number.isInteger(value) || value <= 0)
		throw badArgs(`${name} must be a positive integer, got ${String(value)}`);
}

/** 给了就必须是有限数字：NaN 一路送进 CDP 只会换来一条看不懂的错。 */
function optionalNumber(value: unknown, name: string): void {
	if (value !== undefined && !Number.isFinite(value))
		throw badArgs(`${name} must be a number`);
}

/** 非空字符串。空串按「没写」处理，与扩展侧的判断一致。 */
function nonEmpty(value: unknown): value is string {
	return typeof value === "string" && value !== "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 一个动作的翻法。定位方式、超时与 target 记录都在这里定。
 * 走到这里时 `assertArgs` 已经查过必填参数。
 */
async function planOf(ctx: RunContext, params: ActParams): Promise<ActPlan> {
	const limit = DEFAULT_TIMEOUT_MS;
	const tab = await tabParams(ctx, params.tab, limit);
	const config = ctx.deps.config;
	const opened = { openedTimeoutMs: config.timing.navigateTimeoutMs };
	const openTimeoutMs = Math.max(limit, navigateTimeoutMs(config));
	switch (params.action) {
		case "navigate": {
			// 扩展等加载用配置的导航超时；宿主的 send 超时比它多 2 秒当保险。
			const loadMs = config.timing.navigateTimeoutMs;
			return {
				command: "page.navigate",
				params: {
					...tab,
					url: params.url,
					initScript: params.init,
					timeoutMs: loadMs,
				},
				line: `ok: navigate ${shortUrl(String(params.url))}`,
				timeoutMs: navigateTimeoutMs(config),
				recordsTarget: true,
			};
		}
		case "click":
		case "hover": {
			const target = await resolveTarget(
				ctx,
				tab,
				targetOf(params, params.action),
				limit,
			);
			const clicking = params.action === "click";
			const extra = clicking ? opened : {};
			return {
				command: clicking ? "page.click" : "page.hover",
				params: { ...tab, ...target, ...extra },
				line: `ok: ${params.action} ${targetLabel(target)}`,
				timeoutMs: clicking ? openTimeoutMs : limit,
				ref: "ref" in target ? target.ref : undefined,
			};
		}
		case "type": {
			const target = await resolveOptionalTarget(
				ctx,
				tab,
				optionalTargetOf(params, "type"),
				limit,
			);
			return {
				command: "page.type",
				params: {
					...tab,
					...target,
					text: params.text ?? "",
					replace: params.replace === true,
					per_char: params.per_char === true,
					key: params.key,
					...opened,
				},
				line: "ok: type",
				timeoutMs: openTimeoutMs,
			};
		}
		case "fill": {
			const field = await fillFieldOf(ctx, tab, params, limit);
			return {
				command: "page.fill",
				params: { ...tab, fields: [field], ...opened },
				line: "ok: fill",
				timeoutMs: openTimeoutMs,
			};
		}
		case "press": {
			const target = await resolveOptionalTarget(
				ctx,
				tab,
				optionalTargetOf(params, "press"),
				limit,
			);
			return {
				command: "page.key",
				params: { ...tab, ...target, key: params.key, ...opened },
				line: `ok: press ${String(params.key)}`,
				timeoutMs: openTimeoutMs,
			};
		}
		case "drag": {
			const from = await resolveTarget(
				ctx,
				tab,
				targetOf(params.from, "drag from"),
				limit,
			);
			const to = await resolveTarget(
				ctx,
				tab,
				targetOf(params.to, "drag to"),
				limit,
			);
			return {
				command: "page.drag",
				params: { ...tab, from, to, steps: config.input.dragSteps },
				line: `ok: drag ${targetLabel(from)} -> ${targetLabel(to)}`,
				timeoutMs: limit,
			};
		}
		case "scroll":
			return {
				command: "page.scroll",
				params: {
					...tab,
					...(await resolveOptionalTarget(
						ctx,
						tab,
						optionalTargetOf(params, "scroll"),
						limit,
					)),
					dx: params.dx ?? 0,
					dy: params.dy ?? 0,
					steps: config.input.scrollSteps,
				},
				line: "ok: scroll",
				timeoutMs: limit,
			};
		case "upload":
			return {
				command: "page.upload",
				params: {
					...tab,
					...(await resolveOptionalTarget(
						ctx,
						tab,
						optionalTargetOf(params, "upload"),
						limit,
					)),
					paths: params.paths,
					timeoutMs: limit,
				},
				line: `ok: upload ${(params.paths as unknown[] | undefined)?.length ?? 0} files`,
				timeoutMs: limit,
			};
		case "eval": {
			const timeoutMs =
				typeof params.timeout === "number" ? params.timeout : limit;
			return {
				command: "page.evaluate",
				params: { ...tab, js: params.js, timeoutMs },
				line: "ok: eval",
				timeoutMs: timeoutMs + 2_000,
			};
		}
		case "wait": {
			const waitMs =
				typeof params.timeout === "number" ? params.timeout : DEFAULT_WAIT_MS;
			return {
				command: "page.waitFor",
				params: {
					...tab,
					kind: params.kind,
					value: params.value,
					timeoutMs: waitMs,
				},
				line: `ok: wait ${String(params.kind)}=${String(params.value)}`,
				timeoutMs: Math.max(limit, waitMs + 2_000),
			};
		}
		default:
			throw unknownAction(params.action);
	}
}

/** 动作名不在 12 个之内。schema 挡过一遍，执行器再挡一次。 */
function unknownAction(action: string): ExecError {
	return badArgs(`unknown action: ${action}`);
}

/** 单字段填充：收成扩展的 fields 一项。 */
async function fillFieldOf(
	ctx: RunContext,
	tab: Record<string, unknown>,
	params: ActParams,
	timeoutMs: number,
): Promise<Record<string, unknown>> {
	const target = await resolveTarget(
		ctx,
		tab,
		targetOf(params, "fill"),
		timeoutMs,
	);
	if (typeof params.value !== "string")
		throw badArgs("fill value must be a string", INPUT_HINTS.fill);
	return { ...target, value: params.value };
}

/** 没写定位字段返回 undefined；写了就只接受一个完整定位。 */
function optionalTargetOf(input: unknown, where: string): Locator | undefined {
	if (!isRecord(input)) throw badArgs(`${where} needs an object`);
	const keys = ["ref", "selector", "label", "x", "y"];
	return keys.some((key) => input[key] !== undefined)
		? targetOf(input, where)
		: undefined;
}

/** 一次只能用一个定位方式；坐标必须成对。 */
function targetOf(input: unknown, where: string): Locator {
	if (isRecord(input)) {
		const { ref, selector, label, x, y } = input;
		if (x === undefined && y === undefined) {
			if (nonEmpty(ref) && selector === undefined && label === undefined)
				return { ref };
			if (nonEmpty(selector) && ref === undefined && label === undefined)
				return { selector };
			if (nonEmpty(label) && ref === undefined && selector === undefined)
				return { label };
		} else if (
			ref === undefined &&
			selector === undefined &&
			label === undefined &&
			typeof x === "number" &&
			Number.isFinite(x) &&
			typeof y === "number" &&
			Number.isFinite(y)
		) {
			return { x, y };
		}
	}
	throw badArgs(`${where} needs ref, selector, label or x with y`);
}

async function resolveOptionalTarget(
	ctx: RunContext,
	tab: Record<string, unknown>,
	target: Locator | undefined,
	timeoutMs: number,
): Promise<Locator | undefined> {
	return target === undefined
		? undefined
		: await resolveTarget(ctx, tab, target, timeoutMs);
}

/** label 先按可访问名称和可见文本找，唯一命中才换成 ref。 */
async function resolveTarget(
	ctx: RunContext,
	tab: Record<string, unknown>,
	target: Locator,
	timeoutMs: number,
): Promise<Locator> {
	if (!("label" in target)) return target;
	const snapshot = (await call(
		ctx,
		"page.snapshot",
		{
			...tab,
			...snapshotOptions(ctx, "refs"),
			query: target.label,
		},
		timeoutMs,
	)) as Snapshot;
	const elements = (snapshot.elements ?? []).filter(
		(element) => typeof element.ref === "string" && element.ref !== "",
	);
	const needle = normalizeLabel(target.label);
	const name = (element: (typeof elements)[number]) =>
		normalizeLabel(element.name);
	const text = (element: (typeof elements)[number]) =>
		normalizeLabel(element.text);
	const matches = [
		elements.filter((element) => name(element) === needle),
		elements.filter((element) => text(element) === needle),
		elements.filter((element) => name(element).includes(needle)),
		elements.filter((element) => text(element).includes(needle)),
	].find((tier) => tier.length > 0);
	const only = matches?.length === 1 ? matches[0] : undefined;
	if (only !== undefined) return { ref: only.ref };
	if (matches !== undefined)
		throw new ExecError(
			{
				...errorInfo(
					"bad_args",
					`label "${target.label}" matches ${matches.length} elements; pass ref`,
				),
				hint: "pass the ref of the intended control",
			},
			elementCandidatesText(matches),
		);
	const fallback = (await call(
		ctx,
		"page.snapshot",
		{ ...tab, ...snapshotOptions(ctx, "refs") },
		timeoutMs,
	)) as Snapshot;
	const candidates = elementCandidatesText(fallback.elements ?? []);
	throw new ExecError(
		{
			...errorInfo("bad_args", `label "${target.label}" matched no element`),
			hint: "check the label or pass ref",
		},
		candidates === "" ? undefined : candidates,
	);
}

function normalizeLabel(value: string | undefined): string {
	return (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

function targetLabel(locator: Locator): string {
	if ("ref" in locator) return locator.ref;
	if ("selector" in locator) return `selector=${locator.selector}`;
	if ("label" in locator) return `label=${locator.label}`;
	return `x=${locator.x} y=${locator.y}`;
}

function formatDelta(dx: number, dy: number): string {
	const parts: string[] = [];
	if (dy !== 0) parts.push(`dy=${dy}`);
	if (dx !== 0) parts.push(`dx=${dx}`);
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
