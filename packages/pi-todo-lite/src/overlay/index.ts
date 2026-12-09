import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type KeyId, matchesKey, type TUI } from "@earendil-works/pi-tui";
import type { Config } from "../config/index.ts";
import type { Task } from "../plan/index.ts";
import { renderStatus, type WidgetConfig } from "../view/index.ts";
import { createWidget, STATUS_KEY } from "./widget.ts";

export { createWidgetConfig } from "./widget.ts";

type Notify = (
	ctx: ExtensionContext,
	message: string,
	type: "info" | "warning" | "error",
) => void;

type OverlayDeps = {
	config: Config;
	widgetConfig: WidgetConfig;
	getTasks: () => Task[];
	getActiveCtx: () => ExtensionContext | undefined;
	notify: Notify;
};

export type Overlay = {
	refresh(): void;
	toggle(ctx: ExtensionContext): void;
	restore(): void;
	closePopup(): void;
	shutdown(ctx: ExtensionContext): void;
};

export function createOverlay(deps: OverlayDeps): Overlay {
	const { config, widgetConfig, getTasks, getActiveCtx, notify } = deps;
	const widget = createWidget(config, widgetConfig, getTasks);

	/** 折叠只收起表体，浮窗留一行。只切视图，不碰账。 */
	let collapsed = false;

	/** 挂载是异步的：释放时换一代，晚到的旧工厂自己退场，浮窗不会叠。 */
	type Mounted = { done: () => void };
	let mounted: Mounted | undefined;
	let popup: Mounted | undefined;
	let generation = 0;
	/** 最近一次写到底栏的文本。宿主每帧都会问 visible()，靠它去重。 */
	let lastStatus: string | undefined;
	let tui: TUI | undefined;

	const canDraw = (
		ctx: ExtensionContext | undefined,
	): ctx is ExtensionContext =>
		config.ui.widget.enabled &&
		ctx?.hasUI === true &&
		typeof ctx.ui?.custom === "function";

	const canWriteStatus = (
		ctx: ExtensionContext | undefined,
	): ctx is ExtensionContext =>
		config.ui.widget.enabled &&
		ctx?.hasUI === true &&
		typeof ctx.ui?.setStatus === "function";

	const writeStatus = (
		ctx: ExtensionContext | undefined,
		text: string | undefined,
	): void => {
		if (!canWriteStatus(ctx) || text === lastStatus) return;
		lastStatus = text;
		ctx.ui.setStatus(STATUS_KEY, text);
	};

	const overlayError = (error: unknown): string =>
		`pi-todo: cannot show the overlay: ${error instanceof Error ? error.message : String(error)}`;

	/** 窄屏时浮窗让位，底栏留一行，口径同折叠后的那一行。 */
	const syncNarrowStatus = (ctx: ExtensionContext, termWidth: number): void => {
		const tasks = getTasks();
		const narrow =
			tasks.length > 0 && termWidth < config.ui.overlay.minTerminalWidth;
		writeStatus(
			ctx,
			narrow ? renderStatus(tasks, widgetConfig, termWidth) : undefined,
		);
	};

	const releaseOverlay = (): void => {
		generation += 1;
		const previous = mounted;
		mounted = undefined;
		tui = undefined;
		previous?.done();
	};

	const mountOverlay = (ctx: ExtensionContext): void => {
		releaseOverlay();
		if (!canDraw(ctx)) return;

		const mine = generation;
		const entry: Mounted = { done: () => {} };
		mounted = entry;
		void ctx.ui
			.custom(
				(handle, theme, _keybindings, done) => {
					entry.done = () => done(undefined);
					// 晚到的旧工厂：不挂，立刻退场（宿主看到 closed 就不会 showOverlay）
					if (mine !== generation) {
						entry.done();
						return { render: () => [], invalidate: () => {} };
					}
					tui = handle;
					return widget(theme);
				},
				{
					overlay: true,
					overlayOptions: {
						anchor: config.ui.overlay.anchor,
						width: config.ui.overlay.width,
						margin: config.ui.overlay.margin,
						nonCapturing: true,
						visible: (termWidth) => {
							if (mine !== generation) return false;
							syncNarrowStatus(ctx, termWidth);
							return (
								getTasks().length > 0 &&
								termWidth >= config.ui.overlay.minTerminalWidth
							);
						},
					},
				},
			)
			.catch((error: unknown) => {
				// 宿主没挂上：别把这次的句柄当已挂，否则后续更新只在旧句柄上要求重绘，永远不再试
				if (mounted === entry) mounted = undefined;
				notify(ctx, overlayError(error), "error");
			});
	};

	const refreshStatus = (ctx: ExtensionContext | undefined): void => {
		writeStatus(ctx, renderStatus(getTasks(), widgetConfig));
	};

	/**
	 * 浮窗的唯一开关。空表、折叠、没有 UI 都不该占着 ctx.ui.custom：
	 * 那个交互要到 done() 才结束，pi 会把它当成一直在等用户。
	 */
	const syncOverlay = (): void => {
		if (config.ui.mode === "status") return;
		const ctx = getActiveCtx();
		const tasks = getTasks();
		const width = tui?.terminal.columns;
		if (ctx !== undefined && !collapsed && tasks.length > 0 && canDraw(ctx)) {
			if (mounted === undefined) mountOverlay(ctx);
			else tui?.requestRender();
			return;
		}
		if (mounted !== undefined) releaseOverlay();
		if (ctx === undefined) return;
		// 折叠时留一行，口径同底栏；浮窗已卸载，宽度只有它能给，没有就交给底栏自己截
		writeStatus(
			ctx,
			collapsed && tasks.length > 0
				? renderStatus(tasks, widgetConfig, width)
				: undefined,
		);
	};

	const closePopup = (): void => {
		const previous = popup;
		popup = undefined;
		previous?.done();
	};

	/** Esc、q，或再按一次折叠键。浮层抢焦点时宿主的快捷键到不了编辑器，只能在这儿认。 */
	const closeKey = (data: string): boolean =>
		data === "q" ||
		matchesKey(data, "escape") ||
		(config.ui.shortcut.toggle !== "off" &&
			matchesKey(data, config.ui.shortcut.toggle as KeyId));

	const openPopup = (ctx: ExtensionContext): void => {
		const tasks = getTasks();
		if (popup !== undefined || !canDraw(ctx) || tasks.length === 0) return;

		const entry: Mounted = { done: () => {} };
		popup = entry;
		void ctx.ui
			.custom(
				(_handle, theme, _keybindings, done) => {
					entry.done = () => {
						if (popup === entry) popup = undefined;
						done(undefined);
					};
					// 晚到的旧工厂：这一轮已经被关掉或换新了，不挂，立刻退场（同 mountOverlay）
					if (popup !== entry) {
						entry.done();
						return { render: () => [], invalidate: () => {} };
					}
					const table = widget(theme);
					return {
						render: (width: number) => table.render(width),
						invalidate: () => table.invalidate(),
						handleInput: (data: string) => {
							if (closeKey(data)) entry.done();
						},
					};
				},
				{
					overlay: true,
					overlayOptions: {
						anchor: config.ui.overlay.anchor,
						width: config.ui.overlay.width,
						margin: config.ui.overlay.margin,
					},
				},
			)
			.catch((error: unknown) => {
				if (popup === entry) popup = undefined;
				notify(ctx, overlayError(error), "error");
			});
	};

	const refresh = (): void => {
		if (config.ui.mode === "status") refreshStatus(getActiveCtx());
		else syncOverlay();
	};

	const toggle = (ctx: ExtensionContext): void => {
		if (config.ui.mode === "status") {
			if (popup === undefined) openPopup(ctx);
			else closePopup();
			return;
		}
		collapsed = !collapsed;
		syncOverlay();
	};

	const restore = (): void => {
		releaseOverlay();
		closePopup();
		// 折叠是会话内的视图状态，新会话从展开开始
		collapsed = false;
		refresh();
	};

	const shutdown = (ctx: ExtensionContext): void => {
		releaseOverlay();
		closePopup();
		collapsed = false;
		writeStatus(ctx, undefined);
	};

	return { refresh, toggle, restore, closePopup, shutdown };
}
