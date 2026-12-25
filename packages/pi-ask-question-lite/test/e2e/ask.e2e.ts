import { randomBytes } from "node:crypto";
import * as sdk from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { expect, it } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import ask from "../../src/index.ts";

it("asks once and returns the deployment name typed by the user", async () => {
	const name = `field-${randomBytes(6).toString("hex")}`;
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
				for (const key of ["\x1b[B", "\x1b[B", "\r", ...name, "\r"])
					form.handleInput?.(key);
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
				"Use the ask tool once to let me choose a deployment name. Show one single-select question with exactly two options, Cedar and Maple. I may enter a custom answer. Reply with only my chosen name.",
			);
			expect(forms).toHaveLength(1);
			expect(forms[0]).toContain("Cedar");
			expect(forms[0]).toContain("Maple");
			expect(session.messages).toContainEqual(
				expect.objectContaining({
					role: "toolResult",
					toolName: "ask",
					isError: false,
					details: expect.objectContaining({
						answers: [expect.objectContaining({ custom: name })],
					}),
				}),
			);
			expect(session.getLastAssistantText()?.trim()).toBe(name);
		},
	);
});
