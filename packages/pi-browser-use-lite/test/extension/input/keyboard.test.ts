import { afterEach, expect, it } from "vitest";
import {
	type ChromeStub,
	extensionUrl,
	stubChrome,
	uninstallChrome,
} from "./chrome-stub.ts";

interface KeyEvent {
	type: string;
	key: string;
	code?: string;
	windowsVirtualKeyCode?: number;
	text?: string;
	modifiers?: number;
	commands?: string[];
}

interface KeyboardModule {
	press: (params: Record<string, unknown>) => Promise<unknown>;
	type: (params: Record<string, unknown>) => Promise<unknown>;
	fill: (params: Record<string, unknown>) => Promise<unknown>;
}

const { press, type, fill } = (await import(
	extensionUrl("input/keyboard.js")
)) as KeyboardModule;

/** 桩的 Runtime.evaluate 应答：可见、可编辑按用例开关、其余当元素中心。 */
function stubKeyboard(
	options: { editable?: boolean; focus?: string } = {},
): ChromeStub {
	return stubChrome({
		evaluate: (expression) => {
			if (expression === "document.visibilityState") return "visible";
			if (expression.includes("activeElement"))
				return (
					options.focus ?? (options.editable === true ? "editable" : "field")
				);
			return { x: 10, y: 20 };
		},
		executeScript: (spec) => {
			if (!spec.func) return [{ result: undefined }];
			return [
				{
					result: {
						ok: true,
						value: {
							url: "https://example.test/",
							title: "Test",
							element: {
								ref: "e1",
								tag: "input",
								role: "textbox",
								name: "",
								text: "",
								rect: { x: 10, y: 20, width: 0, height: 0 },
							},
						},
					},
				},
			];
		},
	});
}

function keyEvents(stub: ChromeStub): KeyEvent[] {
	return stub.calls
		.filter((call) => call.method === "Input.dispatchKeyEvent")
		.map((call) => call.params as unknown as KeyEvent);
}

function keyDowns(stub: ChromeStub): KeyEvent[] {
	return keyEvents(stub).filter((event) => event.type !== "keyUp");
}

function keyUps(stub: ChromeStub): KeyEvent[] {
	return keyEvents(stub).filter((event) => event.type === "keyUp");
}

function insertedTexts(stub: ChromeStub): string[] {
	return stub.calls
		.filter((call) => call.method === "Input.insertText")
		.map((call) => String(call.params.text));
}

function mouseEvents(stub: ChromeStub): Record<string, unknown>[] {
	return stub.calls
		.filter((call) => call.method === "Input.dispatchMouseEvent")
		.map((call) => call.params);
}

afterEach(() => {
	uninstallChrome();
});

it("AC2: press 收到 Ctrl+A 先按 Control，再按 A，最后逆序松开", async () => {
	const stub = stubKeyboard();

	const result = await press({ tabId: 101, key: "Ctrl+A" });

	const events = keyEvents(stub);
	expect(events.map((event) => [event.type, event.key])).toEqual([
		["keyDown", "Control"],
		["rawKeyDown", "A"],
		["keyUp", "A"],
		["keyUp", "Control"],
	]);
	expect(events[0]).toMatchObject({
		key: "Control",
		code: "ControlLeft",
		windowsVirtualKeyCode: 17,
		modifiers: 0,
	});
	expect(events[1]).toMatchObject({
		type: "rawKeyDown",
		key: "A",
		code: "KeyA",
		modifiers: 2,
	});
	expect(events[3]).toEqual({
		type: "keyUp",
		key: "Control",
		code: "ControlLeft",
		windowsVirtualKeyCode: 17,
		modifiers: 0,
	});
	expect(result).toEqual({ key: "A", modifiers: 2 });
});

it("多个修饰键按 Meta、Ctrl、Alt、Shift 顺序按下，松开时保留仍按住的位", async () => {
	const stub = stubKeyboard();

	await press({ tabId: 113, key: "Ctrl+Shift+Tab" });

	expect(keyDowns(stub).map((event) => [event.key, event.modifiers])).toEqual([
		["Control", 0],
		["Shift", 2],
		["Tab", 10],
	]);
	expect(keyUps(stub).map((event) => [event.key, event.modifiers])).toEqual([
		["Tab", 10],
		["Shift", 2],
		["Control", 0],
	]);
});

it("Shift+Tab 按下 Shift 本身，主键仍带 text", async () => {
	const stub = stubKeyboard();

	await press({ tabId: 111, key: "Shift+Tab" });

	const downs = keyDowns(stub);
	expect(downs.map((event) => event.key)).toEqual(["Shift", "Tab"]);
	expect(downs[0]).toMatchObject({ modifiers: 0 });
	expect(downs[1]).toMatchObject({ type: "keyDown", text: "\t", modifiers: 8 });
	expect(keyUps(stub).map((event) => [event.key, event.modifiers])).toEqual([
		["Tab", 8],
		["Shift", 0],
	]);
});

it("普通输入框默认移到末尾后整段插入", async () => {
	const stub = stubKeyboard({ editable: false });
	await type({ tabId: 102, text: "ab" });
	expect(keyUps(stub).map((event) => event.key)).toEqual(["End"]);
	expect(insertedTexts(stub)).toEqual(["ab"]);
});

it("type 带定位时先真实点击再输入", async () => {
	const stub = stubKeyboard({ editable: false });

	await type({ tabId: 130, selector: "#email", text: "hi" });

	const mouse = mouseEvents(stub);
	expect(mouse.map((event) => event.type)).toEqual([
		"mouseMoved",
		"mousePressed",
		"mouseReleased",
	]);
	expect(mouse[1]).toMatchObject({
		x: 10,
		y: 20,
		button: "left",
		buttons: 1,
		clickCount: 1,
	});
	const firstMouse = stub.calls.findIndex(
		(call) => call.method === "Input.dispatchMouseEvent",
	);
	const firstInput = stub.calls.findIndex(
		(call) =>
			call.method === "Input.dispatchKeyEvent" ||
			call.method === "Input.insertText",
	);
	expect(firstMouse).toBeGreaterThanOrEqual(0);
	expect(firstInput).toBeGreaterThan(firstMouse);
	expect(insertedTexts(stub)).toEqual(["hi"]);
});

it("press 带定位时先真实点击再按键", async () => {
	const stub = stubKeyboard();

	await press({ tabId: 131, x: 42, y: 84, key: "Enter" });

	const mouse = mouseEvents(stub);
	expect(mouse.map((event) => event.type)).toEqual([
		"mouseMoved",
		"mousePressed",
		"mouseReleased",
	]);
	expect(mouse[0]).toMatchObject({ x: 42, y: 84 });
	expect(keyDowns(stub)[0]).toMatchObject({ key: "Enter", code: "Enter" });
	const firstMouse = stub.calls.findIndex(
		(call) => call.method === "Input.dispatchMouseEvent",
	);
	const firstKey = stub.calls.findIndex(
		(call) => call.method === "Input.dispatchKeyEvent",
	);
	expect(firstKey).toBeGreaterThan(firstMouse);
});

it("type 与 press 不带定位时不发鼠标事件", async () => {
	const stub = stubKeyboard();

	await type({ tabId: 132, text: "x" });
	await press({ tabId: 132, key: "Enter" });

	expect(mouseEvents(stub)).toEqual([]);
});

it("AC3: perCharacter 先移到末尾，再逐字符发事件", async () => {
	const stub = stubKeyboard({ editable: false });

	await type({ tabId: 102, text: "ab", perCharacter: true });

	const downs = keyDowns(stub);
	expect(downs[0]).toMatchObject({
		type: "rawKeyDown",
		key: "End",
		code: "End",
		commands: ["moveToEndOfDocument"],
	});
	expect(downs.slice(1).map((event) => [event.key, event.text])).toEqual([
		["a", "a"],
		["b", "b"],
	]);
	// End 也松开，每个字符各一对。
	expect(keyUps(stub).map((event) => event.key)).toEqual(["End", "a", "b"]);
	expect(insertedTexts(stub)).toHaveLength(0);
});

it("type 的焦点不在可编辑元素上时不挪光标，按键照发", async () => {
	const stub = stubKeyboard({ focus: "none" });

	await type({ tabId: 112, text: "x", perCharacter: true });

	expect(keyDowns(stub).map((event) => event.commands)).toEqual([undefined]);
	expect(keyUps(stub).map((event) => event.key)).toEqual(["x"]);
});

it("AC4: contenteditable 上 type 只发一次 Input.insertText", async () => {
	const stub = stubKeyboard({ editable: true });

	await type({ tabId: 103, text: "hello" });

	expect(insertedTexts(stub)).toEqual(["hello"]);
	expect(keyDowns(stub).map((event) => event.commands)).toEqual([
		["moveToEndOfDocument"],
	]);
	expect(keyUps(stub).map((event) => event.key)).toEqual(["End"]);
});

it("AC5: replace 先发全选与删除，然后才输入", async () => {
	const stub = stubKeyboard({ editable: false });

	await type({ tabId: 104, text: "x", replace: true });

	const downs = keyDowns(stub);
	expect(downs[0]).toMatchObject({ key: "Control", modifiers: 0 });
	expect(downs[1]).toMatchObject({
		key: "a",
		code: "KeyA",
		modifiers: 2,
		commands: ["selectAll"],
	});
	expect(downs[2]).toMatchObject({ key: "Delete", code: "Delete" });
	expect(insertedTexts(stub)).toEqual(["x"]);
	// replace 已经清空，不需要再移到末尾。
	expect(
		downs.some((event) => event.commands?.[0] === "moveToEndOfDocument"),
	).toBe(false);
	// 全选（A 与 Control 依次松开）、删除，每个键都松开。
	expect(keyUps(stub).map((event) => event.key)).toEqual([
		"a",
		"Control",
		"Delete",
	]);
});

it("交付物: press Enter 发一对 keyDown/keyUp", async () => {
	const stub = stubKeyboard();

	const result = await press({ tabId: 105, key: "Enter" });

	expect(keyDowns(stub)[0]).toMatchObject({
		key: "Enter",
		code: "Enter",
		windowsVirtualKeyCode: 13,
		text: "\r",
		modifiers: 0,
	});
	expect(keyUps(stub)[0]).toEqual({
		type: "keyUp",
		key: "Enter",
		code: "Enter",
		windowsVirtualKeyCode: 13,
		modifiers: 0,
	});
	expect(result).toEqual({ key: "Enter", modifiers: 0 });
});

it("交付物: fill 逐字段点击后整体替换", async () => {
	const stub = stubKeyboard({ editable: false });

	await fill({ tabId: 106, fields: [{ selector: "#name", value: "pi" }] });

	const downs = keyDowns(stub);
	expect(downs[1]).toMatchObject({ commands: ["selectAll"] });
	expect(downs).toHaveLength(3);
	expect(insertedTexts(stub)).toEqual(["pi"]);
	const mouse = stub.calls
		.filter((call) => call.method === "Input.dispatchMouseEvent")
		.map((call) => call.params);
	expect(mouse).toHaveLength(3);
	expect(mouse[0]).toMatchObject({ x: 10, y: 20 });
});

it("fill 收 ref 解析出的坐标，点在该点上", async () => {
	const stub = stubKeyboard({ editable: false });

	await fill({
		tabId: 114,
		fields: [{ x: 42, y: 84, value: "pi" }],
	});

	const mouse = stub.calls
		.filter((call) => call.method === "Input.dispatchMouseEvent")
		.map((call) => call.params);
	expect(mouse[0]).toMatchObject({ x: 42, y: 84 });
});

it("fill 在每次点击前才解析 ref，定位不会提前失效", async () => {
	const stub = stubKeyboard({ editable: false });
	const order: string[] = [];

	await fill({
		tabId: 115,
		fields: [
			{
				ref: "e1",
				value: "a",
				locate: async () => {
					order.push("locate e1");
					return { x: 5, y: 6 };
				},
			},
			{
				ref: "e2",
				value: "b",
				locate: async () => {
					order.push("locate e2");
					return { x: 7, y: 8 };
				},
			},
		],
	});

	const pressed = stub.calls
		.filter(
			(call) =>
				call.method === "Input.dispatchMouseEvent" &&
				call.params.type === "mousePressed",
		)
		.map((call) => [call.params.x, call.params.y]);

	expect(order).toEqual(["locate e1", "locate e2"]);
	expect(pressed).toEqual([
		[5, 6],
		[7, 8],
	]);
});

it("单字符键保留大小写：小写 a 不写成大写 A", async () => {
	const stub = stubKeyboard();

	const result = await press({ tabId: 120, key: "a" });

	expect(keyDowns(stub)[0]).toMatchObject({
		key: "a",
		code: "KeyA",
		windowsVirtualKeyCode: 65,
		text: "a",
		modifiers: 0,
	});
	expect(result).toEqual({ key: "a", modifiers: 0 });
});

it("大写字母照原样发，页面看到的也是大写", async () => {
	const stub = stubKeyboard();

	const result = await press({ tabId: 121, key: "A" });

	expect(keyDowns(stub)[0]).toMatchObject({
		key: "A",
		code: "KeyA",
		text: "A",
	});
	expect(result).toEqual({ key: "A", modifiers: 0 });
});

it('Space 与单个空格都按空格键发出，事件里是 " "', async () => {
	const named = stubKeyboard();
	await press({ tabId: 122, key: "Space" });
	uninstallChrome();

	const literal = stubKeyboard();
	await press({ tabId: 123, key: " " });

	for (const stub of [named, literal])
		expect(keyDowns(stub)[0]).toMatchObject({
			key: " ",
			code: "Space",
			windowsVirtualKeyCode: 32,
			text: " ",
		});
});

it("F1 到 F12 进键位表，不带 text", async () => {
	const stub = stubKeyboard();

	await press({ tabId: 124, key: "F1" });
	await press({ tabId: 124, key: "F12" });

	expect(
		keyDowns(stub).map((event) => [
			event.key,
			event.code,
			event.windowsVirtualKeyCode,
			event.text,
		]),
	).toEqual([
		["F1", "F1", 112, ""],
		["F12", "F12", 123, ""],
	]);
});

it("bad_args: 缺 key 时抛错且不发 CDP", async () => {
	const stub = stubKeyboard();

	await expect(press({ tabId: 107 })).rejects.toThrow(
		"bad_args: key is required",
	);

	expect(stub.debugger.sendCommand).not.toHaveBeenCalled();
});

it("bad_args: fields 为空时抛错且不发 CDP", async () => {
	const stub = stubKeyboard();

	await expect(fill({ tabId: 108, fields: [] })).rejects.toThrow("bad_args");

	expect(stub.debugger.sendCommand).not.toHaveBeenCalled();
});

it("bad_args: 键位表外的键名抛错且不发 CDP", async () => {
	const stub = stubKeyboard();

	await expect(press({ tabId: 109, key: "F13" })).rejects.toThrow(
		"bad_args: unknown key: F13",
	);

	expect(stub.debugger.sendCommand).not.toHaveBeenCalled();
});

it("交付物: 键位表外的字符只靠 text 插入", async () => {
	const stub = stubKeyboard({ editable: false });

	await type({ tabId: 110, text: "中", perCharacter: true });

	const chars = keyDowns(stub).filter((event) => event.commands === undefined);
	expect(chars).toEqual([expect.objectContaining({ key: "中", text: "中" })]);
});
