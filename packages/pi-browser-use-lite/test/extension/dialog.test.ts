import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	type ChromeStub,
	extensionUrl,
	stubChrome,
	uninstallChrome,
} from "./input/chrome-stub.ts";

interface DialogModule {
	assertNoDialog(tabId: number): void;
	untilDialog(tabId: number, work: Promise<unknown>): Promise<unknown>;
	answerDialog(tabId: number, answer: boolean | string): Promise<unknown>;
}

let stub: ChromeStub;
let dialog: DialogModule;

beforeEach(async () => {
	vi.resetModules();
	stub = stubChrome();
	dialog = (await import(extensionUrl("dialog.js"))) as DialogModule;
});
afterEach(() => {
	uninstallChrome();
	vi.useRealTimers();
});

const opens = (type: string, message: string, tabId = 7) =>
	stub.emit({ tabId }, "Page.javascriptDialogOpening", { type, message });
const answers = () =>
	stub.calls
		.filter(({ method }) => method === "Page.handleJavaScriptDialog")
		.map(({ params }) => params);

it("alert 自动确认，内容跟着动作的结果转告一次", async () => {
	const work = Promise.resolve({ ok: 1 });
	opens("alert", "Saved!");

	expect(await dialog.untilDialog(7, work)).toEqual({
		ok: 1,
		notices: ["alert: Saved!"],
	});
	expect(await dialog.untilDialog(7, work)).toEqual({ ok: 1 });
	expect(answers()).toEqual([{ accept: true }]);
});

it("confirm 打断动作并挡住其他命令，回答后给出原动作的结果", async () => {
	let finish: (value: unknown) => void = () => {};
	const click = new Promise((resolve) => {
		finish = resolve;
	});
	const running = dialog.untilDialog(7, click);
	opens("confirm", "Delete it?");

	expect(await running).toEqual({
		dialog: { type: "confirm", message: "Delete it?" },
	});
	expect(() => dialog.assertNoDialog(7)).toThrow(
		"dialog_open: confirm: Delete it?",
	);
	expect(() => dialog.assertNoDialog(8)).not.toThrow();

	const answered = dialog.answerDialog(7, false);
	finish({ changed: 1 });
	expect(await answered).toEqual({ changed: 1 });
	expect(answers()).toEqual([{ accept: false }]);
	expect(() => dialog.assertNoDialog(7)).not.toThrow();
});

it("回答后又弹一个时，继续交给调用方", async () => {
	const running = dialog.untilDialog(7, new Promise(() => {}));
	opens("confirm", "Sure?");
	await running;

	const answered = dialog.answerDialog(7, true);
	opens("prompt", "Type the name");
	expect(await answered).toEqual({
		dialog: { type: "prompt", message: "Type the name" },
	});
});

it("文字只能回答 prompt，说错了弹窗还开着", async () => {
	opens("confirm", "Sure?");
	await expect(dialog.answerDialog(7, "yes")).rejects.toThrow("true or false");
	expect(() => dialog.assertNoDialog(7)).toThrow("dialog_open");

	stub.emit({ tabId: 7 }, "Page.javascriptDialogClosed", {});
	opens("prompt", "Name?");
	await dialog.answerDialog(7, "Lin");
	expect(answers()).toEqual([{ accept: true, promptText: "Lin" }]);
});

it("用户自己关掉弹窗后不再拦命令；弹窗稍晚出现也接得住", async () => {
	opens("confirm", "Sure?");
	stub.emit({ tabId: 7 }, "Page.javascriptDialogClosed", {});
	expect(() => dialog.assertNoDialog(7)).not.toThrow();

	const answered = dialog.answerDialog(7, true);
	opens("confirm", "Late");
	expect(await answered).toEqual({});

	vi.useFakeTimers();
	const none = expect(dialog.answerDialog(7, true)).rejects.toThrow(
		"no dialog is open",
	);
	await vi.advanceTimersByTimeAsync(1_500);
	await none;
});
