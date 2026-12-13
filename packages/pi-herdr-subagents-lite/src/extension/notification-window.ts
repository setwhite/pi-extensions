import { errorText } from "../protocol/index.ts";
import type { Envelope } from "../run/index.ts";
import type { Delivery } from "./deliver.ts";

/** 合并窗口只推迟通知。窗口内到达的结算仍立即排队落盘。 */
export function createNotificationWindow(delayMs: number) {
	let timer: ReturnType<typeof setTimeout> | undefined;

	return {
		get active(): boolean {
			return timer !== undefined;
		},
		handler(
			delivery: Delivery,
			report: (message: string) => void,
		): (envelope: Envelope) => Promise<void> {
			const onError = (error: unknown) =>
				report(`subagent result not delivered: ${errorText(error)}`);
			return (envelope) => {
				if (timer === undefined && delayMs > 0) {
					timer = setTimeout(() => {
						timer = undefined;
						void delivery.flush().catch(onError);
					}, delayMs);
					timer.unref?.();
				}
				return delivery.stage([envelope]);
			};
		},
		cancel(): void {
			clearTimeout(timer);
			timer = undefined;
		},
	};
}
