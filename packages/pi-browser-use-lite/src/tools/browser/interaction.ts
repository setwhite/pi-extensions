import type { Snapshot, TabInfo } from "../../format/index.ts";
import { DEFAULT_COMMAND_TIMEOUT_MS } from "../../protocol/index.ts";
import { observation, snapshotArgs } from "./page.ts";
import type { Batch } from "./run.ts";
import type { Step } from "./steps.ts";

export interface Feedback {
	textChanged?: boolean;
	fieldChanged?: boolean;
	fieldMatches?: boolean;
	adopted?: number;
	/** The same tab now shows another address. */
	navigated?: boolean;
	opened?: TabInfo[];
	note?: string;
	/** Already reported. They are the response to the action. */
	notices?: string[];
	downloads?: string[];
	/** False when no text field had the focus while typing. */
	focused?: boolean;
	/** The dropdown option that was picked. */
	option?: string;
	changed?: Snapshot["changes"];
	snapshot?: Snapshot;
	snapshotError?: string;
}

type InputStep = Extract<
	Step,
	{ op: "click" | "hover" | "type" | "key" | "drag" | "scroll" | "upload" }
>;

/** Upper bound. The browser stops waiting once requests and DOM are quiet. */
const ACTION_SETTLE_MS = 2500;

export function expectResponse(step: Step) {
	return (
		step.op === "click" ||
		(step.op === "key" && step.value === "Enter") ||
		(step.op === "type" && step.key === "Enter")
	);
}

// Consecutive input and observation can use the companion's single DOM
// collection. A skipped input leaves the observation for the main loop.
export async function interact(
	batch: Batch,
	step: InputStep,
	next?: Step,
): Promise<Feedback | "skipped"> {
	const {
		send,
		session: { config },
		locate,
	} = batch;
	const {
		input: motion,
		output: limits,
		timing: { navigateTimeoutMs: load },
	} = config;
	const snapshot = observation(next)
		? snapshotArgs(next, limits)
		: !next && config.tools.chrome_see.enabled && expectResponse(step)
			? snapshotArgs({ op: "read", value: "" }, limits, 0)
			: undefined;
	const gesture = {
		openedTimeoutMs: load,
		...(next?.op === "text" &&
			!next.value &&
			!next.offset &&
			expectResponse(step) && { trackText: true }),
		...(!next && snapshot && { diffText: true }),
		...(next?.op === "tabs" && expectResponse(step) && { waitForOpened: true }),
		...((snapshot || expectResponse(step)) && { settleMs: ACTION_SETTLE_MS }),
		snapshot,
	};
	const timeout =
		Math.max(load + 2000, DEFAULT_COMMAND_TIMEOUT_MS) + 2 * ACTION_SETTLE_MS;

	switch (step.op) {
		case "click":
		case "hover": {
			const point = await locate(step.value, step.optional);
			if (!point) return "skipped";
			if (step.op === "click")
				return send<Feedback>("page.click", { ...point, ...gesture }, timeout);
			await send("page.hover", { ...point });
			return {};
		}
		case "type":
			return send<Feedback>(
				"page.type",
				{
					...(await locate(step.at)),
					text: step.value,
					key: step.key,
					replace: step.replace,
					per_char: step.perChar,
					...gesture,
				},
				timeout,
			);
		case "key":
			return send<Feedback>(
				"page.key",
				{ ...(await locate(step.at)), key: step.value, ...gesture },
				timeout,
			);
		case "drag":
			return send<Feedback>("page.drag", {
				from: await locate(step.value),
				to: await locate(step.to),
				steps: motion.dragSteps,
				...(snapshot && { settleMs: ACTION_SETTLE_MS }),
				snapshot,
			});
		case "scroll":
			return send<Feedback>("page.scroll", {
				...(await locate(step.at)),
				dy: step.value,
				dx: step.dx,
				steps: motion.scrollSteps,
				// Scrolling is how lazy sections load. Report what appeared.
				...(!next && config.tools.chrome_see.enabled && { diffText: true }),
				settleMs: ACTION_SETTLE_MS,
				snapshot,
			});
		case "upload":
			return send<Feedback>("page.upload", {
				...(await locate(step.at)),
				paths: step.value,
				timeoutMs: DEFAULT_COMMAND_TIMEOUT_MS,
				snapshot,
			});
	}
}
