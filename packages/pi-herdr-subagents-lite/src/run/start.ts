import { HerdrError, type StartAgentInput } from "../herdr/index.ts";

/** 只碰启动、时钟与退避：run 的其它状态不参与，单测可直接构造。 */
export interface StartSeam {
	client: { startAgent(input: StartAgentInput): Promise<void> };
	now: () => number;
	delay: (ms: number) => Promise<void>;
}

const BUSY_BACKOFF_MS = 100;
const BUSY_BUDGET_MS = 5_000;

/** Windows 上新开的 shell 还没回到 prompt 时，agent.start 回 agent_pane_busy（实测见 research/0010）。 */
function isPaneBusy(error: unknown): boolean {
	return error instanceof HerdrError && error.code === "agent_pane_busy";
}

/**
 * 起 agent，遇 agent_pane_busy 按 100ms 退避重试，预算 5 秒。
 * 其它错误与超时原样抛出；aborted 每拍复查，取消立刻收手，由调用方的下一处检查判定。
 */
export async function startAgentWhenReady(
	seam: StartSeam,
	input: StartAgentInput,
	aborted: () => boolean = () => false,
): Promise<void> {
	const deadline = seam.now() + BUSY_BUDGET_MS;
	for (;;) {
		if (aborted()) {
			return;
		}
		try {
			await seam.client.startAgent(input);
			return;
		} catch (error) {
			if (!isPaneBusy(error) || seam.now() >= deadline) {
				throw error;
			}
		}
		await seam.delay(BUSY_BACKOFF_MS);
	}
}
