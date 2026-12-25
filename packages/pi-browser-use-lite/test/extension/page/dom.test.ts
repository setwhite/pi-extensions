import { expect, it } from "vitest";
import {
	append,
	el,
	fakeDocument,
	loadSnapshotPage,
	type SnapshotElement,
} from "./fake-page.ts";

function findElement(
	elements: SnapshotElement[],
	predicate: (element: SnapshotElement) => boolean,
): SnapshotElement {
	const found = elements.find(predicate);
	if (!found) throw new Error("element not found");
	return found;
}

function byName(elements: SnapshotElement[], name: string): SnapshotElement {
	return findElement(elements, (element) => element.name === name);
}

function withFrame(
	doc: ReturnType<typeof fakeDocument>,
	options: Parameters<typeof el>[1] = {},
) {
	const frame = el("iframe", options, []);
	frame.contentDocument = doc;
	return frame;
}

it("同名按钮保留可见行文案，不读编辑区或隐藏字段。行变更后旧 ref 失效", () => {
	const button = el("button", {}, ["Copy"]);
	const title = el("span", {}, ["Blue"]);
	const row = el("div", {}, [
		title,
		el("span", { visible: false }, ["hidden-secret"]),
		el("textarea", {}, ["private"]),
		el("span", { attrs: { contenteditable: "true" } }, ["draft"]),
		button,
	]);
	const other = el("div", {}, ["South ", el("button", {}, ["Copy"])]);
	const { collect, page } = loadSnapshotPage({
		body: el("body", {}, [row, other]),
	});
	const snapshot = collect();
	const copies = snapshot.elements.filter((item) => item.name === "Copy");
	expect(copies).toMatchObject([{ context: "Blue" }, { context: "South" }]);
	expect(JSON.stringify(snapshot)).not.toMatch(/hidden-secret|private|draft/);
	const ref = byName(copies, "Copy").ref;
	title.childNodes.splice(0, 1, { nodeType: 3, textContent: "Red" });
	expect(() => page.resolve({ ref })).toThrow("stale");
});

it("output 状态可见，空占位和内部隐藏文字不进入控件列表", () => {
	const result = el("output", {}, [
		"Ready",
		el("span", { visible: false }, ["hidden-secret"]),
		el("input", { value: "private" }),
	]);
	const { collect } = loadSnapshotPage({
		body: el("body", {}, [el("output"), result]),
	});
	for (const light of [true, false]) {
		const entries = collect({ light }).elements.filter(
			(item) => item.tag === "output",
		);
		expect(entries).toMatchObject([
			{ role: "status", name: "Ready", text: "Ready" },
		]);
		expect(JSON.stringify(entries)).not.toMatch(/hidden-secret|private/);
	}
});

it("复用列表行或换表单时，旧 ref 不能点击新对象", () => {
	const button = el("button", {}, ["Delete"]);
	const row = el("tr", { attrs: { "data-id": "184" } }, [button]);
	const { page, collect } = loadSnapshotPage({ body: el("body", {}, [row]) });
	const old = byName(collect().elements, "Delete").ref;
	(row.attributes as Map<string, string>).set("data-id", "185");
	collect({ light: true });
	expect(() => page.resolve({ ref: old })).toThrow("stale");
	const ref = byName(collect().elements, "Delete").ref;
	button.form = { action: "/submit" };
	expect(() => page.resolve({ ref })).toThrow("stale");
});

it("内部采集不确认新草稿，替换前重新核对焦点和值，不回显输入", () => {
	const field = el("input", {
		value: "old-private",
		attrs: { placeholder: "Memo" },
	});
	const { document, collect, page } = loadSnapshotPage({
		body: el("body", {}, [field]),
	});
	const ref = byName(collect().elements, "Memo").ref;
	expect(() => page.inspect({ ref, replacing: true })).toThrow("lost focus");
	Object.assign(document, { activeElement: field });
	field.value = "new-private";
	const feedback = page.collect({ light: true, fieldRef: ref });
	expect(feedback).toMatchObject({ fieldChanged: true });
	expect(JSON.stringify(feedback)).not.toContain("private");
	expect(() => page.inspect({ ref, replacing: true })).toThrow("field changed");
	const next = collect();
	expect(JSON.stringify(next)).not.toContain("private");
	const fresh = byName(next.elements, "Memo").ref;
	expect(fresh).not.toBe(ref);
	expect(() => page.inspect({ ref: fresh, replacing: true })).not.toThrow();
});

it("点击前检查 iframe 内外命中，外层遮罩也拒绝", () => {
	const button = el("button", {}, ["Submit"]);
	const inner = fakeDocument({ body: el("body", {}, [button]) });
	const frame = withFrame(inner);
	const { document, collect, page } = loadSnapshotPage({
		body: el("body", {}, [frame]),
	});
	Object.assign(inner, { elementFromPoint: () => button });
	Object.assign(document, { elementFromPoint: () => frame });
	const ref = byName(collect().elements, "Submit").ref;
	const check = () => page.inspect({ ref, point: { x: 20, y: 5 } });
	expect(check).not.toThrow();
	Object.assign(document, { elementFromPoint: () => el("div") });
	expect(check).toThrow("covered");
});

it("在窗口内但被内部滚动列表裁掉的行，点击前先滚出来", () => {
	const row = (name: string, y: number) =>
		el("button", { rect: { x: 0, y, width: 100, height: 20 } }, [name]);
	const [seen, below] = [row("Seen", 40), row("Below", 460)];
	const list = el("div", { rect: { x: 0, y: 0, width: 200, height: 420 } }, [
		seen,
		below,
	]);
	Object.assign(list, { scrollHeight: 900, clientHeight: 420 });
	const { collect, page } = loadSnapshotPage({ body: el("body", {}, [list]) });
	const { elements } = collect();
	for (const name of ["Seen", "Below"])
		page.inspect({ ref: byName(elements, name).ref, scroll: true });
	expect(seen.scrollCalls).toBe(0);
	expect(below.scrollCalls).toBe(1);
});

function stripRect(element: SnapshotElement) {
	const copy = { ...element };
	delete copy.rect;
	return copy;
}

it("顶层优先遍历同源 iframe，ref 跨文档不撞号且带 frame", () => {
	const topButton = el("button", {}, ["Top action"]);
	const childButton = el("button", {}, ["Child action"]);
	const frame = withFrame(
		fakeDocument({ body: el("body", {}, [childButton]) }),
	);
	const page = loadSnapshotPage({
		body: el("body", {}, [el("p", {}, ["top text"]), topButton, frame]),
	});

	const first = page.collect();
	const top = byName(first.elements, "Top action");
	const child = byName(first.elements, "Child action");

	expect(top.ref).toMatch(/^[0-9a-z]{4}0e\d+$/);
	expect(child.ref).toMatch(/^[0-9a-z]{4}1e\d+$/);
	expect(top.ref).not.toBe(child.ref);
	expect(top.frame).toBeUndefined();
	expect(child.frame).toBe("f1");
	expect(first.elements.indexOf(top)).toBeLessThan(
		first.elements.indexOf(child),
	);
	expect(first.bodyText.indexOf("top text")).toBeLessThan(
		first.bodyText.indexOf("Child action"),
	);
	expect(page.page.resolve({ ref: top.ref })).toBe(topButton);
	expect(page.page.resolve({ ref: child.ref })).toBe(childButton);

	const nextButton = el("button", {}, ["Next action"]);
	frame.contentDocument = fakeDocument({
		body: el("body", {}, [nextButton]),
	});
	expect(() => page.page.resolve({ ref: child.ref })).toThrow(
		`ref ${child.ref} is stale; take a new snapshot`,
	);

	const second = page.collect();
	const next = byName(second.elements, "Next action");
	expect(next.ref).not.toBe(child.ref);
	expect(next.frame).toBe("f2");
	expect(() => page.page.resolve({ ref: child.ref })).toThrow("is stale");
});

it("标签页之间的 ref 不碰撞，串页 ref 报 stale", () => {
	const leftButton = el("button", {}, ["Left"]);
	const rightButton = el("button", {}, ["Right"]);
	const left = loadSnapshotPage({ body: el("body", {}, [leftButton]) });
	const right = loadSnapshotPage({ body: el("body", {}, [rightButton]) });
	const leftRef = left.collect().elements[0]?.ref ?? "";
	const rightRef = right.collect().elements[0]?.ref ?? "";

	expect(leftRef).not.toBe(rightRef);
	expect(() => right.page.resolve({ ref: leftRef })).toThrow("is stale");
	expect(right.page.resolve({ ref: rightRef })).toBe(rightButton);
});

it("元素 detach 后 reinsert：采集间隔内保留 ref，跨过清理由重新分配", () => {
	const button = el("button", {}, ["Save"]);
	const body = el("body", {}, [button]);
	const page = loadSnapshotPage({ body });
	const firstRef = page.collect().elements[0]?.ref ?? "";

	body.childNodes.shift();
	button.isConnected = false;
	append(body, button);
	button.isConnected = true;
	expect(page.collect().elements[0]?.ref).toBe(firstRef);

	body.childNodes.shift();
	button.isConnected = false;
	expect(page.collect().elements).toEqual([]);
	expect(() => page.page.resolve({ ref: firstRef })).toThrow("is stale");

	append(body, button);
	button.isConnected = true;
	const next = page.collect().elements[0];
	expect(next?.ref).not.toBe(firstRef);
	expect(page.page.resolve({ ref: next?.ref })).toBe(button);
});

it("同源 iframe 最多进 3 层，第 4 层不遍历", () => {
	const doc4 = fakeDocument({
		body: el("body", {}, [el("button", {}, ["Level 4"])]),
	});
	const frame4 = withFrame(doc4);
	const doc3 = fakeDocument({
		body: el("body", {}, [el("button", {}, ["Level 3"]), frame4]),
	});
	const frame3 = withFrame(doc3);
	const doc2 = fakeDocument({
		body: el("body", {}, [el("button", {}, ["Level 2"]), frame3]),
	});
	const frame2 = withFrame(doc2);
	const doc1 = fakeDocument({
		body: el("body", {}, [el("button", {}, ["Level 1"]), frame2]),
	});
	const frame1 = withFrame(doc1);
	const page = loadSnapshotPage({
		body: el("body", {}, [
			el("button", {}, ["Top level"]),
			el("h1", {}, ["Top heading"]),
			frame1,
		]),
	});
	doc1.body?.childNodes.unshift({ nodeType: 3, textContent: "child text" });

	const collected = page.collect();
	const names = collected.elements.map((element) => element.name);

	expect(names).toEqual([
		"Top level",
		"Top heading",
		"Level 1",
		"Level 2",
		"Level 3",
	]);
	expect(collected.elements.map((element) => element.frame)).toEqual([
		undefined,
		undefined,
		"f1",
		"f2",
		"f3",
	]);
	expect(collected.bodyText).toContain("Top level");
	expect(collected.bodyText).toContain("Level 3");
	expect(collected.bodyText).not.toContain("Level 4");
	expect(collected.blockedFrames).toBe(0);
});

it("iframe 内元素坐标换算到顶层视口，含 client 边框与嵌套偏移", () => {
	const button = el(
		"button",
		{ rect: { x: 10, y: 20, width: 50, height: 30 } },
		["Go"],
	);
	const innerDoc = fakeDocument({ body: el("body", {}, [button]) });
	const innerFrame = withFrame(innerDoc, {
		rect: { x: 5, y: 6, width: 200, height: 100 },
		clientLeft: 1,
		clientTop: 4,
	});
	const outerDoc = fakeDocument({
		body: el("body", {}, [innerFrame]),
	});
	const outerFrame = withFrame(outerDoc, {
		rect: { x: 100, y: 200, width: 300, height: 200 },
		clientLeft: 2,
		clientTop: 3,
	});
	const page = loadSnapshotPage({
		body: el("body", {}, [outerFrame]),
	});
	const found = byName(page.collect().elements, "Go");

	expect(found.rect).toEqual({ x: 118, y: 233, width: 50, height: 30 });
});

it("元素的顶层坐标在屏内，但超出子文档视口时仍需滚动", () => {
	const button = el(
		"button",
		{ rect: { x: 0, y: 260, width: 60, height: 20 } },
		["Clipped"],
	);
	const frame = withFrame(fakeDocument({ body: el("body", {}, [button]) }), {
		rect: { x: 0, y: 10, width: 300, height: 100 },
	});
	const page = loadSnapshotPage({ body: el("body", {}, [frame]) });
	page.page.inspect({
		ref: byName(page.collect().elements, "Clipped").ref,
		scroll: true,
	});
	expect(button.scrollCalls).toBe(1);
	expect(frame.scrollCalls).toBe(0);
});

it("iframe 内元素不可见时滚动元素与祖先 frame，已可见时不滚", () => {
	const farButton = el(
		"button",
		{ rect: { x: 0, y: 10, width: 100, height: 20 } },
		["Far inside"],
	);
	const farFrame = withFrame(
		fakeDocument({ body: el("body", {}, [farButton]) }),
		{ rect: { x: 0, y: 900, width: 300, height: 200 } },
	);
	const nearButton = el(
		"button",
		{ rect: { x: 0, y: 10, width: 100, height: 20 } },
		["Near inside"],
	);
	const nearFrame = withFrame(
		fakeDocument({ body: el("body", {}, [nearButton]) }),
		{ rect: { x: 0, y: 100, width: 300, height: 200 } },
	);
	const page = loadSnapshotPage({
		body: el("body", {}, [farFrame, nearFrame]),
	});
	const elements = page.collect().elements;
	const farRef = byName(elements, "Far inside").ref;
	const nearRef = byName(elements, "Near inside").ref;

	page.page.inspect({ ref: farRef, scroll: true });
	expect(farButton.scrollCalls).toBe(1);
	expect(farFrame.scrollCalls).toBe(1);
	expect(nearButton.scrollCalls).toBe(0);

	page.page.inspect({ ref: nearRef, scroll: true });
	expect(nearButton.scrollCalls).toBe(0);
	expect(nearFrame.scrollCalls).toBe(0);
});

it("跨域 iframe 不进入并计入 blockedFrames", () => {
	const sameButton = el("button", {}, ["Same origin"]);
	const sameDoc = fakeDocument({
		body: el("body", {}, [sameButton]),
	});
	const sameFrame = withFrame(sameDoc);
	const crossFrame = el("iframe", {}, []);
	const throwingFrame = el("iframe", {}, []);
	Object.defineProperty(throwingFrame, "contentDocument", {
		get() {
			throw new Error("blocked by origin");
		},
	});
	const page = loadSnapshotPage({
		body: el("body", {}, [
			el("p", {}, ["Top text"]),
			sameFrame,
			crossFrame,
			throwingFrame,
		]),
	});

	const collected = page.collect();

	expect(collected.blockedFrames).toBe(2);
	expect(collected.elements.map((element) => element.name)).toEqual([
		"Same origin",
	]);
	expect(collected.bodyText).toContain("Top text");
	expect(collected.bodyText).toContain("Same origin");
});

it("CSS selector 深查按顶层优先进同源 iframe，shadow 只认 ref", () => {
	const topTarget = el("button", { attrs: { id: "target" } }, ["Top target"]);
	const childTarget = el(
		"button",
		{
			attrs: { id: "target" },
			rect: { x: 10, y: 20, width: 80, height: 20 },
		},
		["Child target"],
	);
	const childDoc = fakeDocument({
		body: el("body", {}, [
			childTarget,
			el(
				"button",
				{
					attrs: { id: "onlyChild" },
					rect: { x: 10, y: 20, width: 80, height: 20 },
				},
				["Only child"],
			),
		]),
	});
	const frame = withFrame(childDoc, {
		rect: { x: 100, y: 200, width: 300, height: 150 },
		clientLeft: 2,
		clientTop: 3,
	});
	const shadowButton = el("button", { attrs: { id: "shadow" } }, ["Shadow"]);
	const page = loadSnapshotPage({
		body: el("body", {}, [
			topTarget,
			frame,
			el("div", { shadowChildren: [shadowButton] }),
		]),
	});

	const top = page.page.inspect({ selector: "#target" });
	expect(top.element.name).toBe("Top target");
	expect(top.element.frame).toBeUndefined();
	const child = page.page.inspect({ selector: "#onlyChild" });
	expect(child.element.name).toBe("Only child");
	expect(child.element.frame).toBe("f1");
	expect(child.element.rect).toEqual({
		x: 112,
		y: 223,
		width: 80,
		height: 20,
	});
	expect(page.page.resolve({ selector: "#onlyChild" })).toBe(
		childDoc.body?.children[1],
	);

	expect(() => page.page.inspect({ selector: "#shadow" })).toThrow(
		"selector matched no element: #shadow",
	);
	const shadowRef = byName(page.collect().elements, "Shadow").ref;
	expect(page.page.resolve({ ref: shadowRef })).toBe(shadowButton);
});

it("字段名走 element.labels，状态并入元素且不回显输入值", () => {
	const emailLabel = el("label", {}, ["Email"]);
	const email = el("input", {
		attrs: { type: "email", placeholder: "you@example.test" },
		value: "typed-email-secret",
		disabled: true,
		labels: [emailLabel],
	});
	const password = el("input", {
		attrs: { type: "password", placeholder: "enter-password-secret" },
		value: "typed-password-secret",
	});
	const passwordWithLabel = el("input", {
		attrs: { type: "password", "aria-label": "Password" },
		value: "typed-password-2",
	});
	const checkbox = el("input", { attrs: { type: "checkbox" }, checked: true });
	const countryLabel = el("label", {}, ["Country"]);
	const select = el("select", { value: "us", labels: [countryLabel] }, [
		el("option", { attrs: { role: "option", "aria-selected": "true" } }, [
			"USA",
		]),
	]);
	const menu = el("button", { attrs: { "aria-expanded": "true" } }, ["Menu"]);
	const disabledButton = el("button", { disabled: true }, ["Off"]);
	const tab = el("div", { attrs: { role: "tab", "aria-selected": "true" } }, [
		"Tab",
	]);
	const noteLabel = el("label", {}, ["Note"]);
	const editable = el(
		"div",
		{ attrs: { contenteditable: "true" }, labels: [noteLabel] },
		["typed-editable-secret"],
	);
	const wrappedLabel = el("label", {}, ["Wrapped"]);
	const wrappedInput = el("input", { attrs: { type: "text" } });
	append(wrappedLabel, wrappedInput);
	const page = loadSnapshotPage({
		body: el("body", {}, [
			email,
			password,
			passwordWithLabel,
			checkbox,
			select,
			menu,
			disabledButton,
			tab,
			editable,
			wrappedLabel,
		]),
	});

	const collected = page.collect();
	const json = JSON.stringify(collected);

	expect(collected).not.toHaveProperty("fields");
	expect(json).not.toContain("typed-email-secret");
	expect(json).not.toContain("typed-password-secret");
	expect(json).not.toContain("typed-password-2");
	expect(json).not.toContain("enter-password-secret");
	expect(json).not.toContain("typed-editable-secret");

	const emailElement = findElement(
		collected.elements,
		(element) => element.name === "Email",
	);
	expect(emailElement).toMatchObject({
		type: "email",
		disabled: true,
		filled: true,
		text: "",
	});
	expect(emailElement).not.toHaveProperty("value");

	const passwordElement = findElement(
		collected.elements,
		(element) => element.type === "password" && element.name === "",
	);
	expect(passwordElement).toMatchObject({ filled: true, type: "password" });
	expect(passwordElement).not.toHaveProperty("value");
	expect(
		findElement(collected.elements, (element) => element.name === "Password"),
	).toMatchObject({ type: "password", filled: true });
	expect(
		findElement(collected.elements, (element) => element.type === "checkbox"),
	).toMatchObject({ checked: true });
	expect(
		findElement(collected.elements, (element) => element.type === "checkbox"),
	).not.toHaveProperty("filled");
	expect(byName(collected.elements, "Country")).toMatchObject({ filled: true });
	expect(byName(collected.elements, "USA")).toMatchObject({ selected: true });
	expect(byName(collected.elements, "Menu")).toMatchObject({ expanded: true });
	expect(byName(collected.elements, "Off")).toMatchObject({ disabled: true });
	expect(byName(collected.elements, "Tab")).toMatchObject({ selected: true });
	expect(byName(collected.elements, "Note")).toMatchObject({
		filled: true,
		text: "",
	});
	expect(byName(collected.elements, "Wrapped")).toMatchObject({ type: "text" });
});

it("标题、祖先控件和关联标签不能带出内部编辑区和 textarea 的内容", () => {
	const editor = el(
		"h2",
		{ attrs: { contenteditable: "true", id: "editor" } },
		["secret-heading"],
	);
	const wrapper = el(
		"section",
		{ attrs: { role: "group", id: "wrapper", tabindex: "0" } },
		["Public", editor],
	);
	const label = el("label", {}, [
		"Message",
		el("textarea", {}, ["secret-message"]),
	]);
	const page = loadSnapshotPage({
		body: el("body", {}, [
			wrapper,
			label,
			el("input", { attrs: { "aria-labelledby": "editor" } }),
		]),
	});
	for (const result of [
		page.collect(),
		page.collect({ light: true }),
		page.page.inspect({ selector: "#wrapper" }),
	]) {
		expect(JSON.stringify(result)).not.toContain("secret-");
	}
	expect(byName(page.collect().elements, "Message").tag).toBe("textarea");
	expect(byName(page.collect().elements, "Public").role).toBe("group");
});

it("collect({light:true}) 省略 rect、headings、bodyText，元素与正常采集一致", () => {
	const button = el("button", {}, ["Save"]);
	const label = el("label", {}, ["Name"]);
	const input = el("input", {
		attrs: { type: "text" },
		value: "typed-secret",
		labels: [label],
	});
	const page = loadSnapshotPage({
		body: el("body", {}, [
			el("h1", {}, ["Title"]),
			button,
			input,
			el("p", {}, ["Body text"]),
		]),
	});

	const full = page.collect();
	const light = page.collect({ light: true });

	expect(full.headings.length).toBeGreaterThan(0);
	expect(full.bodyText).toContain("Body text");
	expect(light).not.toHaveProperty("headings");
	expect(light).not.toHaveProperty("bodyText");
	expect(light.blockedFrames).toBe(full.blockedFrames);
	for (const element of light.elements)
		expect(element).not.toHaveProperty("rect");
	expect(light.elements).toEqual(full.elements.map(stripRect));
	expect(light.elements.map((element) => element.ref)).toEqual(
		full.elements.map((element) => element.ref),
	);
});

it("light 先采集时，后续正常采集沿用同一批 ref", () => {
	const button = el("button", {}, ["Save"]);
	const page = loadSnapshotPage({ body: el("body", {}, [button]) });

	const light = page.collect({ light: true });
	const full = page.collect();

	expect(light.elements[0]?.ref).toBe(full.elements[0]?.ref);
	expect(full.elements[0]?.rect).toBeDefined();
});
