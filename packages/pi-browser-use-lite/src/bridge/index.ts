/**
 * 本地 HTTP 桥的门面：组装端口归属（ownership）、命令队列（queue）与四个端点（http）。
 * SPEC-0001 桥协议：命令按发起顺序串行入队，一次 `GET /next` 只取一条。
 * 本模块不认识工具语义，只搬运 action 与 params。
 */

import { randomUUID } from "node:crypto";
import {
	type ActionName,
	BridgeError,
	type BridgeStatus,
	CONNECTED_WINDOW_MS,
	DEFAULT_COMMAND_TIMEOUT_MS,
	DEFAULT_HOLD_MS,
	type ErrorClass,
	FIRST_POLL_GRACE_MS,
	type ForwardRequest,
	type ForwardResponse,
} from "../protocol/index.ts";
import { bridgeErrorFrom, createHandler } from "./http.ts";
import { BridgeOwnership } from "./ownership.ts";
import { CommandQueue, type PendingEntry } from "./queue.ts";

/** 等首次轮询时，两次 `describe()` 之间的间隔。 */
const FIRST_POLL_WAIT_MS = 100;
const QUEUE_TIMEOUT_MS = 120_000;

/** 四种取消路径共用一句，免得同一件事有几种说法。 */
const ABORTED = "the caller aborted the command";

export interface BridgeOptions {
	/** 端口。传 0 让系统分配，测试用。 */
	port: number;
	/** 宿主版本，用 {@link HOST_VERSION}。扩展报回的版本与它不一致就拒绝后续命令。 */
	hostVersion: string;
	/** `/next` 的挂起时长，默认 {@link DEFAULT_HOLD_MS}。 */
	holdMs?: number;
}

export interface SendOptions {
	/** 超时从扩展取走命令时算。默认 {@link DEFAULT_COMMAND_TIMEOUT_MS}。 */
	timeoutMs?: number;
	/** 取消。触发后命令出队，不再投递给扩展。 */
	signal?: AbortSignal;
}

export class Bridge {
	readonly holdMs: number;
	private readonly hostVersion: string;
	private readonly owner: BridgeOwnership;
	private readonly commands = new CommandQueue();
	private lastSeenAt: number | undefined;
	private extensionVersion: string | undefined;
	private versionMismatch = false;

	constructor(options: BridgeOptions) {
		this.holdMs = options.holdMs ?? DEFAULT_HOLD_MS;
		this.hostVersion = options.hostVersion;
		this.owner = new BridgeOwnership({
			port: options.port,
			handler: createHandler({
				url: () => this.url,
				status: () => this.status(),
				holdMs: this.holdMs,
				hostVersion: this.hostVersion,
				onPoll: (reportedVersion) => this.onPoll(reportedVersion),
				versionMismatch: () => this.versionMismatch,
				sendLocal: (action, params, sendOptions) =>
					this.sendLocal(action, params, sendOptions),
				commands: this.commands,
			}),
		});
	}

	/** 服务地址。`start()` 之后端口才是真实值。 */
	get url(): string {
		return this.owner.url;
	}

	get connected(): boolean {
		return (
			this.lastSeenAt !== undefined &&
			Date.now() - this.lastSeenAt < CONNECTED_WINDOW_MS
		);
	}

	/** 绑端口。端口已被同包的桥占着就退成 client，被别的进程占着就抛错。 */
	async start(): Promise<void> {
		await this.owner.listen();
	}

	/** 停服务。在途命令与排队命令都以 `bridge_unreachable` 结束，挂起的 `/next` 立刻返回。 */
	async stop(): Promise<void> {
		this.commands.cancelAll();
		for (const entry of this.commands.entries())
			this.commands.fail(
				entry,
				new BridgeError("bridge_unreachable", "the bridge stopped mid-command"),
			);
		await this.owner.close();
	}

	status(): BridgeStatus {
		return {
			mode: this.owner.mode,
			url: this.url,
			connected: this.connected,
			lastSeenAt: this.lastSeenAt,
			queuedCommands: this.commands.queuedCount,
			pendingCommands: this.commands.pendingCount,
			extensionVersion: this.extensionVersion,
		};
	}

	/**
	 * 给 `/chrome status` 看的真实状态。client 模式本地看不见扩展，问 owner 要；
	 * owner 答不上话就退回本地视图——它没在服务，谁也算不上连着。
	 */
	async describe(): Promise<BridgeStatus> {
		const local = this.status();
		if (local.mode !== "client") return local;
		const seen = await this.owner.probe();
		return seen === undefined
			? local
			: { ...seen, mode: "client", url: this.url };
	}

	/**
	 * 等扩展第一次轮询。只等从未见过的扩展：`lastSeenAt` 已定义说明它来过，
	 * 过期了就立即返回，交给调用方快速报 `extension_missing`。
	 * client 模式 `describe()` 会问 owner，所以两种模式共用这一份。
	 */
	async waitForFirstPoll(
		timeoutMs: number = FIRST_POLL_GRACE_MS,
	): Promise<BridgeStatus> {
		const deadline = Date.now() + timeoutMs;
		for (;;) {
			const status = await this.describe();
			if (status.connected || status.lastSeenAt !== undefined) return status;
			const remaining = deadline - Date.now();
			if (remaining <= 0) return status;
			await sleep(Math.min(FIRST_POLL_WAIT_MS, remaining));
		}
	}

	/**
	 * 发一条命令，返回它的应答。client 模式转发给端口上的 owner。
	 * 桥没在服务、超时、调用方取消都以 {@link BridgeError} 拒绝。
	 */
	send(
		action: ActionName,
		params?: Record<string, unknown>,
		options: SendOptions = {},
	): Promise<unknown> {
		const mode = this.owner.mode;
		if (mode === "client") return this.sendViaOwner(action, params, options);
		if (mode !== "server")
			return Promise.reject(
				new BridgeError(
					"bridge_unreachable",
					`the bridge is not running (${mode})`,
				),
			);
		return this.sendLocal(action, params, options);
	}

	private sendLocal(
		action: ActionName,
		params: Record<string, unknown> | undefined,
		options: SendOptions,
		queueMs = QUEUE_TIMEOUT_MS,
	): Promise<unknown> {
		const { signal, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS } = options;
		if (this.versionMismatch)
			return Promise.reject(
				new BridgeError(
					"extension_version",
					`extension ${this.extensionVersion}, package ${this.hostVersion}; reload the unpacked extension`,
				),
			);
		if (signal?.aborted)
			return Promise.reject(new BridgeError("aborted", ABORTED));

		const queueDeadline = Date.now() + queueMs;
		const firstCheck =
			this.lastSeenAt === undefined
				? Math.min(queueMs, timeoutMs, FIRST_POLL_GRACE_MS)
				: queueMs;
		return new Promise<unknown>((resolveSend, rejectSend) => {
			const onAbort = () =>
				this.commands.fail(entry, new BridgeError("aborted", ABORTED));
			const entry: PendingEntry = {
				command: { id: randomUUID(), action, params },
				timer: setTimeout(() => {
					const remaining = queueDeadline - Date.now();
					if (this.lastSeenAt !== undefined && remaining > 0)
						entry.timer = setTimeout(() => this.expire(entry), remaining);
					else this.expire(entry);
				}, firstCheck),
				deliver: () => {
					clearTimeout(entry.timer);
					entry.deliveredAt = Date.now();
					entry.timer = setTimeout(() => this.expire(entry), timeoutMs);
					return timeoutMs;
				},
				detach: () => signal?.removeEventListener("abort", onAbort),
				resolve: resolveSend,
				reject: rejectSend,
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			this.commands.add(entry);
		});
	}

	/** 把命令转给 owner 执行。owner 没了就抢端口自己当 server，再把命令发本地。 */
	private async sendViaOwner(
		action: ActionName,
		params: Record<string, unknown> | undefined,
		options: SendOptions,
	): Promise<unknown> {
		const { signal, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS } = options;
		if (signal?.aborted) throw new BridgeError("aborted", ABORTED);

		// 转发与被抢到端口后的本地重发共用这一份预算，抢端口不算新的一次调用。
		const queueDeadline = Date.now() + QUEUE_TIMEOUT_MS;
		const totalMs = QUEUE_TIMEOUT_MS + timeoutMs;
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), totalMs);
		const forwardAbort = () => controller.abort();
		signal?.addEventListener("abort", forwardAbort, { once: true });
		try {
			// owner 从投递时算执行超时，转发端还需等排队。
			const response = await fetch(`${this.url}/command`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					action,
					params,
					timeoutMs,
				} satisfies ForwardRequest),
				signal: controller.signal,
			});
			const body = (await response
				.json()
				.catch(() => ({}))) as Partial<ForwardResponse> & {
				error?: string | { class: ErrorClass; message: string };
			};
			if (response.status === 403)
				throw new BridgeError(
					"bridge_unreachable",
					"the bridge accepts local processes only",
				);
			if (body.ok === true && response.ok) return body.result;
			if (typeof body.error === "object" && body.error !== null)
				throw bridgeErrorFrom(body.error);
			throw new BridgeError(
				"bridge_unreachable",
				`the bridge owner answered HTTP ${response.status} without an error body`,
				"unknown",
			);
		} catch (error) {
			if (error instanceof BridgeError) throw error;
			if (signal?.aborted) throw new BridgeError("aborted", ABORTED, "unknown");
			if (controller.signal.aborted)
				throw new BridgeError(
					"timeout",
					`no result within ${totalMs}ms`,
					"unknown",
				);
			if (!connectionRefused(error))
				throw new BridgeError(
					"bridge_unreachable",
					error instanceof Error ? error.message : String(error),
					"unknown",
				);
			await this.owner.ensureServer();
			const remaining = queueDeadline - Date.now();
			if (remaining <= 0)
				throw new BridgeError(
					"timeout",
					"taking over the bridge port used up the queue budget",
				);
			return this.sendLocal(action, params, options, remaining);
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener("abort", forwardAbort);
		}
	}

	/** 扩展每次轮询：记时间，记版本，据此决定后续命令能不能发。重载扩展后新版会清掉标记。 */
	private onPoll(reportedVersion: string | undefined): void {
		this.lastSeenAt = Date.now();
		if (reportedVersion === undefined) return;
		this.extensionVersion = reportedVersion;
		this.versionMismatch = reportedVersion !== this.hostVersion;
	}

	private expire(entry: PendingEntry): void {
		this.commands.fail(
			entry,
			new BridgeError("timeout", this.timeoutReason(entry)),
		);
	}

	/** 三种失败原因各用一句话，模型据此判断是扩展没在跑还是取走后挂了。 */
	private timeoutReason(entry: PendingEntry): string {
		if (entry.deliveredAt !== undefined)
			return "the extension took the command but never returned a result";
		if (this.lastSeenAt === undefined)
			return "the extension is not polling the bridge";
		return "the extension polled the bridge but did not pick up the command";
	}
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

// 只有连接被拒绝才能确定 owner 没收过命令。中途断线不能换桥重放。
function connectionRefused(error: unknown): boolean {
	const candidate = error as
		| (NodeJS.ErrnoException & { cause?: NodeJS.ErrnoException })
		| undefined;
	return (
		candidate?.code === "ECONNREFUSED" ||
		candidate?.cause?.code === "ECONNREFUSED"
	);
}
