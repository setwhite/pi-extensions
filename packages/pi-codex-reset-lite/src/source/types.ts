import type { Snapshot } from "../news/index.ts";

export type Saved = {
	/** 最近一次确认内容是最新的时间，不是内容变化的时间。 */
	checkedAt: number;
	revision: string;
	snapshot: Snapshot;
};

export type SourceOptions = {
	cachePath: string;
	/** 会话结束时中止在途请求。 */
	signal?: AbortSignal;
	fetch?: typeof fetch;
};

export type Source = {
	readonly saved: Saved | undefined;
	/** 最近一次检查失败的原因；成功后清空。 */
	readonly error: string | undefined;
	/** 到期才联网，从不抛错。force 用于用户主动查询，跳过十分钟间隔。 */
	refresh(force?: boolean): Promise<void>;
};
