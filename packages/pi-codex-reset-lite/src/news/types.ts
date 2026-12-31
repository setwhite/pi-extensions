/** 时间都是毫秒时间戳，0 表示来源没给。 */
export type Window = { from: number; through: number };

/** direct_reset 直接恢复额度；reset_credit 发重置卡，要自己兑换。 */
export type ResetType = "direct_reset" | "reset_credit";

export type Post = { at: number; action: string; text: string; url: string };

export type ResetEvent = {
	type: ResetType;
	phase: string;
	expired: boolean;
	createdAt: number;
	startedAt: number;
	reportedAt: number;
	confirmedAt: number;
	redeemBefore: number;
	/** 有账号实测到账。核实可能晚几天，只有当天核实的时间才放进 verifiedAt。 */
	receipt?: Window & { verifiedAt: number };
	/** 来源推算的时间，不是官方承诺。 */
	estimate?: Window;
	schedule?: Window & { precision: string };
	/** 最新一条相关帖子。 */
	post?: Post;
};

export type Snapshot = {
	/** 早于它的进展不再当作当前消息。 */
	historyFrom: number;
	/** 来源自己的采集是否正常；不正常时可能漏消息。 */
	healthy: boolean;
	events: ResetEvent[];
};

export type NewsStatus =
	| "possible"
	| "planned"
	| "by"
	| "announced"
	| "not confirmed"
	| "in progress"
	| "started"
	| "mostly done"
	| "partial"
	| "done"
	| "canceled"
	| "pending"
	| "use by"
	| "last";

export type News = {
	status: NewsStatus;
	/** from 为 0 表示没有时间；to 等于 from 表示单一时刻。 */
	from: number;
	to: number;
	estimated: boolean;
	post?: Post;
};
