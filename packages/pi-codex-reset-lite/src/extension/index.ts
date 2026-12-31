import { join } from "node:path";
import {
	type ExtensionAPI,
	type ExtensionContext,
	getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { createSource, type Source } from "../source/index.ts";
import { detailsText, statusText } from "../view/index.ts";

const PROVIDER = "openai-codex";
const STATUS_KEY = "codex-reset";
/** 只重算文字；是否联网由 source 决定。 */
const TICK_MS = 60_000;

export type WiringOptions = { agentDir?: string; fetch?: typeof fetch };

export function createWiring(
	options: WiringOptions = {},
): (pi: ExtensionAPI) => void {
	return (pi) => {
		let session: { source: Source; abort: AbortController } | undefined;
		/** 有值表示当前是 Codex 模型，底栏归我们管。 */
		let visible: ExtensionContext | undefined;
		let timer: NodeJS.Timeout | undefined;
		let shown: string | undefined;

		const paint = (): void => {
			if (!visible || !session) return;
			const text = statusText(session.source, Date.now());
			if (text === shown) return;
			shown = text;
			visible.ui.setStatus(STATUS_KEY, text);
		};

		const tick = async (): Promise<void> => {
			paint();
			await session?.source.refresh();
			paint();
		};

		const hide = (): void => {
			clearInterval(timer);
			timer = undefined;
			if (shown !== undefined) visible?.ui.setStatus(STATUS_KEY, undefined);
			shown = undefined;
			visible = undefined;
		};

		const follow = (
			ctx: ExtensionContext,
			provider: string | undefined,
		): void => {
			if (!ctx.hasUI || provider !== PROVIDER) {
				hide();
				return;
			}
			visible = ctx;
			timer ??= setInterval(() => void tick(), TICK_MS).unref();
			void tick();
		};

		const end = (): void => {
			hide();
			session?.abort.abort();
			session = undefined;
		};

		pi.on("session_start", (_event, ctx) => {
			end();
			const abort = new AbortController();
			const cachePath = join(
				options.agentDir ?? getAgentDir(),
				"pi-codex-reset-lite",
				"cache.json",
			);
			const source = createSource({
				cachePath,
				signal: abort.signal,
				fetch: options.fetch,
			});
			session = { source, abort };
			follow(ctx, ctx.model?.provider);
		});
		pi.on("model_select", (event, ctx) => follow(ctx, event.model.provider));
		pi.on("session_tree", (_event, ctx) => follow(ctx, ctx.model?.provider));
		pi.on("session_shutdown", end);

		pi.registerCommand("codex-reset", {
			description: "Check Codex usage reset news",
			handler: async (_args, ctx) => {
				const current = session;
				if (!current) return;
				await current.source.refresh(true);
				if (session !== current) return;
				paint();
				const { source } = current;
				ctx.ui.notify(
					detailsText(source, Date.now()),
					source.error ? "warning" : "info",
				);
			},
		});
	};
}

export default createWiring();
