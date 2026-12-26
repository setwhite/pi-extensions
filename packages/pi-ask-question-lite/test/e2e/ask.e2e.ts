import * as sdk from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { expect, it } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import ask from "../../src/index.ts";

it("uses the user's actual browser workflow to choose the extension", async () => {
	const need =
		"我要在已经登录的 Vivaldi 里筛工单，还得点开详情。没有搜索服务的密钥。";
	const forms: string[] = [];
	sdk.initTheme("dark", false);
	// Only the terminal is simulated. Exercise the extension's real render, key
	// handling, answer serialization and the next provider request.
	const tui = {
		terminal: { rows: 40, columns: 120 },
		requestRender() {},
	} as TUI;
	const theme = {
		fg: (_token: string, text: string) => text,
		style: (text: string) => text,
		bold: (text: string) => text,
	} as unknown as sdk.Theme;
	const ui = {
		custom<T>(
			factory: (
				tui: TUI,
				theme: sdk.Theme,
				keys: unknown,
				done: (value: T) => void,
			) => Component,
		) {
			return new Promise<T>((resolve, reject) => {
				if (forms.length) throw new Error("Unexpected repeated prompt");
				let submitted = false;
				const form = factory(tui, theme, {}, (value) => {
					submitted = true;
					resolve(value);
				});
				forms.push(form.render(120).join("\n"));
				// Navigate by the rendered focus, not a prescribed number of options.
				for (
					let i = 0;
					i < 10 &&
					!form.render(120).some((line) => /›\s*\+ Custom/.test(line));
					i++
				)
					form.handleInput?.("\x1b[B");
				expect(form.render(120).join("\n")).toMatch(/›\s*\+ Custom/);
				for (const key of ["\r", ...need, "\r"]) form.handleInput?.(key);
				if (!submitted)
					reject(
						new Error("Form did not submit after typing the custom answer"),
					);
			});
		},
	} as sdk.ExtensionUIContext;
	await withLivePi(
		sdk,
		{ extensions: [ask], tools: ["ask"] },
		async (session) => {
			await session.bindExtensions({ mode: "tui", uiContext: ui });
			await session.prompt(
				"我只想装一个扩展：pi-web-search-lite 或 pi-browser-use-lite。前者用搜索服务查公开网页，后者通过配套扩展操作 Chromium。先让我选一下主要使用场景，再给出适合我的 pi install 命令和理由，别替我安装。",
			);
			expect(forms).toHaveLength(1);
			expect(forms[0]).toMatch(/网页|搜索|浏览|场景|操作/);
			expect(session.messages).toContainEqual(
				expect.objectContaining({
					role: "toolResult",
					toolName: "ask",
					isError: false,
					details: expect.objectContaining({
						answers: [expect.objectContaining({ custom: need })],
					}),
				}),
			);
			const answer = session.getLastAssistantText() ?? "";
			expect(answer).toContain("pi install npm:pi-browser-use-lite");
			expect(answer).not.toContain("pi install npm:pi-web-search-lite");
			expect(answer).toMatch(/登录|工单|Vivaldi/i);
		},
	);
});
