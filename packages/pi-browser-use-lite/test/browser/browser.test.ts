import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { buildConfig } from "../../src/config/validate.ts";
import { createTargetHolder } from "../../src/extension/target.ts";
import { type ActionName, BridgeError } from "../../src/protocol/index.ts";
import { browserTool } from "../../src/tools/browser/compact.ts";
import { createRefs } from "../../src/tools/browser/refs.ts";
import { runBrowser, type Session } from "../../src/tools/browser/run.ts";
import {
	extensionUrl,
	stubChrome,
	uninstallChrome,
} from "../extension/input/chrome-stub.ts";

function setup(...responses: unknown[]) {
	const calls: { action: ActionName; args: Record<string, unknown> }[] = [];
	let starts = 0;
	const session: Session = {
		config: buildConfig({}, ".", []),
		target: createTargetHolder(),
		outcome: {},
		refs: createRefs(),
		sessionKey: "test",
		bridge: {
			async start() {
				starts++;
			},
			async waitForFirstPoll() {
				return {
					mode: "server",
					url: "http://localhost",
					connected: true,
					queuedCommands: 0,
					pendingCommands: 0,
				};
			},
			async send(action, args = {}, options) {
				assert.ok(options?.signal);
				assert.equal(args.sessionKey, "test");
				calls.push({ action, args });
				if (!responses.length) throw new Error(`unexpected ${action}`);
				const item = responses.shift();
				if (item instanceof Error) throw item;
				return item;
			},
		},
	};
	return {
		session,
		calls,
		starts: () => starts,
		run: (...steps: unknown[]) => runBrowser(session, { steps }),
	};
}
const url = "https://example.org";
const open = ["open", url];
const tab = { id: 4, title: "First", url: url };
const ref = { ref: "r1", name: "Save", role: "button" };
const refs = { mode: "refs", elements: [ref] };
const click = ["click", "@r1"];

test("invalid trailing input never opens a browser, including in disabled groups", async () => {
	const h = setup();
	h.session.config.tools.chrome_cdp.enabled = false;
	const tool = browserTool(h.session.config.tools);
	assert.equal(tool.name, "browser");
	assert.equal(tool.parameters.properties.steps.items.type, "array");
	assert.ok(!tool.description.includes("cdp"));
	for (const step of [
		{},
		{ open: url },
		["open", "file:///test"],
		["click", "css:"],
		["drag", "@r"],
		["type", "@r1", "x", 42],
		["go", "javascript:void 0"],
		["scroll", 1, "xy:1,2"],
		["click", "@x", ["eval", "2"]],
		["click", "x", { sessionKey: "other" }],
		["read", []],
		["read", "x", { offset: 2 }],
		["text", "", 0, 0],
		["cdp", "Page.enable"],
		["wait", "x", 1e12],
		["type", "xy:2,", "x"],
		["optional", true],
		["tabs", false],
		["use", " "],
	]) {
		const result = await h.run(open, step);
		assert.equal(result.details.error?.class, "bad_args", JSON.stringify(step));
		assert.match(result.content[0]?.text ?? "", /^bad_args: step 2/);
	}
	assert.equal((await h.run(...Array(51).fill(click))).isError, true);
	assert.equal(h.starts(), 0);
});

test("blank open skips preview and supports paged text in one call", async () => {
	const h = setup(tab, tab, refs, tab, {
		mode: "text",
		text: "stock",
		nextOffset: 8,
	});
	assert.equal((await h.run(["open"])).isError, false);
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["tab.new"],
	);
	const first = await h.run(open, ["read"]);
	assert.match(first.content[0]?.text ?? "", /@r1 button Save/);
	const result = await h.run(open, ["text", ["price", "stock"], 3, 600]);
	assert.equal(result.isError, false);
	assert.ok(
		result.content[0]?.text.includes(
			'stock\n[next: ["text",["price","stock"],8,600]]',
		),
	);
	assert.equal(h.calls.length, 5);
	assert.equal(h.calls.at(-1)?.args.offset, 3);
	assert.equal(h.calls.at(-1)?.args.limit, 600);
});

test("type+key uses the unique label, follows adoption, fuses read and leaves no typed text in output", async () => {
	const h = setup(
		refs,
		{
			adopted: 8,
			opened: [{ id: 8, title: "Next" }],
			snapshot: { mode: "refs", text: "Welcome" },
		},
		{ value: 4 },
	);
	const r = await h.run(
		["type", "save", "secret", "Enter", true],
		["read", "Welcome"],
		["eval", "2+2"],
	);
	assert.equal(r.details.completed, 3);
	assert.equal(h.session.target.get(), 8);
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["page.snapshot", "page.type", "page.evaluate"],
	);
	const sent = h.calls[1]?.args;
	assert.equal(sent?.ref, "r1");
	assert.equal(sent?.replace, true);
	assert.equal(sent?.key, "Enter");
	assert.partialDeepStrictEqual(sent?.snapshot, { query: "Welcome" });
	assert.ok(!("tabId" in (h.calls[2]?.args ?? {})));
	assert.equal(r.content[0]?.text, "opened 8 Next\nWelcome\n4");
});

test("optional skips only absent labels, never ambiguous or incomplete matches", async () => {
	const optional = ["click", "Save", true];
	const h = setup({ mode: "refs", elements: [] }, refs);
	const result = await h.run(optional, ["read"]);
	assert.equal(result.details.skipped, 1);
	assert.equal(result.details.completed, 1);
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["page.snapshot", "page.snapshot"],
	);
	for (const snapshot of [
		{ ...refs, hints: ["1 more elements omitted; narrow"] },
		{ ...refs, elements: [ref, { ...ref, ref: "r2" }] },
	]) {
		const probe = setup(snapshot);
		const r = await probe.run(optional, click);
		assert.equal(r.isError, true);
		assert.equal(probe.calls.length, 1);
		assert.match(r.content[0]?.text ?? "", /@r1/);
	}
});

test("unknown outcome and failed inline observation both stop without repeating side effects", async () => {
	const h = setup(new BridgeError("timeout", "not confirmed", "unknown"));
	const r = await h.run([...click, true], click);
	assert.equal(r.details.error?.execution, "unknown");
	assert.equal(h.calls.length, 1);
	const failed = setup({ snapshotError: "lost document" });
	const result = await failed.run(click, ["read"], click);
	assert.equal(result.details.completed, 1);
	assert.match(
		result.content[0]?.text ?? "",
		/step 2 page_error: lost document/,
	);
	assert.equal(failed.calls.length, 1);
});

test("only click or Enter followed by tabs requests delayed tab discovery", async () => {
	for (const action of [
		click,
		["key", "Enter"],
		["type", "@r1", "x", "Enter"],
	]) {
		const h = setup(
			{ adopted: 8 },
			{ tabs: [tab, { id: 8 }], targetId: 8 },
			{ ...refs, title: "Child", url },
		);
		const result = await h.run(action, ["tabs"]);
		assert.equal(result.details.completed, 2);
		// A list alone does not say what the new page shows.
		assert.match(result.content[0]?.text ?? "", /page now: Child .*\n@r1/);
		assert.equal(h.calls[0]?.args.waitForOpened, true);
		assert.equal(h.session.target.get(), 8);
		assert.equal(h.calls.length, 3);
	}
	const h = setup({}, {}, {}, { tabs: [] });
	await h.run(click, ["key", "Enter"], ["type", "@r1", "x"], ["tabs"]);
	assert.equal(h.calls.length, 4);
	assert.ok(h.calls.every((c) => !c.args.waitForOpened));
});

test("click → tabs → text reads the delayed child's number, not the same label on the parent", async () => {
	const { dispatch } = await import(extensionUrl("dispatch.js"));
	const h = setup();
	h.session.bridge.send = dispatch;
	const parent = { id: 4, windowId: 1, status: "complete" };
	const child = { ...parent, id: 8, openerTabId: 4, active: true };
	const tabs = [parent];
	vi.useFakeTimers();
	try {
		const stub = stubChrome({
			storage: { "target.tabId.test": 4, "tabs.windowId.test": 1 },
			send(method, params) {
				if (method === "Runtime.evaluate")
					return { result: { value: "visible" } };
				if (params.type === "mouseReleased")
					setTimeout(() => tabs.push(child), 400);
				return {};
			},
			executeScript({ target }) {
				const { tabId } = target as { tabId: number };
				const bodyText = tabId === 8 ? "编号：NEW" : "编号：OLD";
				return [{ result: { ok: true, value: { bodyText } } }];
			},
		});
		Object.assign(stub.tabs, {
			onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
		});
		stub.tabs.get.mockImplementation(async (id) =>
			tabs.find((t) => t.id === id),
		);
		stub.tabs.query.mockImplementation(async () => tabs);
		const pending = h.run(["click", "xy:10,20"], ["tabs"], ["text", "编号"]);
		await vi.advanceTimersByTimeAsync(3000);
		const r = await pending;
		const message = r.content[0]?.text ?? "";
		assert.equal(r.details.completed, 3, message);
		assert.match(message, /\*8 \[active\]/);
		assert.match(message, /编号：NEW/);
		assert.doesNotMatch(message, /编号：OLD|still loading/);
		assert.equal(h.session.target.get(), 8);
		assert.equal(tabs.length, 2);
	} finally {
		vi.useRealTimers();
		uninstallChrome();
	}
});

test("tabs distinguishes the automation target from the active tab without switching", async () => {
	const h = setup({
		targetId: 4,
		tabs: [tab, { id: 8, title: "Report", active: true }],
	});
	const result = await h.run(["tabs"]);
	assert.match(result.content[0]?.text ?? "", /\*4 First/);
	assert.match(result.content[0]?.text ?? "", /8 \[active\] Report/);
	assert.equal(h.calls.length, 1);
});

test("numeric tab id never falls through to title; no foreign tab IDs passed through", async () => {
	const h = setup({ tabs: [{ ...tab, title: "2025" }] });
	const r = await h.run(["close", "2025"]);
	assert.equal(r.details.error?.class, "tab_not_found");
	assert.equal(h.calls.length, 1);
	const own = setup({ tabs: [tab] }, tab, { tabs: [tab] }, { closed: 4 });
	assert.equal(
		(await own.run(["use", "First"], ["close", "4"])).isError,
		false,
	);
	assert.equal(own.session.target.get(), undefined);
	assert.equal(own.calls[3]?.args.tabId, 4);
});

test("output budget prioritizes error and last evidence, not earlier reads", async () => {
	const h = setup(
		{ mode: "text", text: "a".repeat(4000) },
		{ mode: "text", text: "b".repeat(4000) },
		{ value: "evidence" },
		new BridgeError("page_error", "oops"),
	);
	const r = await h.run(["text"], ["text"], ["eval", "x"], click);
	const text = r.content[0]?.text ?? "";
	assert.equal(r.details.truncated, true);
	assert.ok(text.length <= 8000);
	assert.match(text, /^step 4 page_error: oops/);
	assert.match(text, /\nevidence$/);
});

test("a cancelled session cannot start a batch", async () => {
	const h = setup();
	h.session.signal = AbortSignal.abort();
	assert.equal((await h.run(open)).details.error?.class, "aborted");
	assert.equal(h.starts(), 0);
});

test("explicit refs, selectors and coordinates avoid lookup; changed refs are actionable", async () => {
	const h = setup(
		{},
		{},
		{},
		{
			changed: { added: 1, updated: 0, removed: 0, lines: ["+ r5 button Go"] },
		},
	);
	const r = await h.run(
		["hover", "css:#area"],
		["drag", "xy:1,2", "@r2"],
		["scroll", 42, "@r3"],
		["upload", ["sample.txt"], "css:#file"],
	);
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["page.hover", "page.drag", "page.scroll", "page.upload"],
	);
	assert.deepEqual(h.calls[1]?.args.from, { x: 1, y: 2 });
	assert.deepEqual(h.calls[1]?.args.to, { ref: "r2" });
	assert.equal(r.content[0]?.text, "+ @r5 button Go");
});

test("wait explains the condition before any I/O", async () => {
	const h = setup();
	const example = '["wait","Results",5000]';
	assert.ok(browserTool(h.session.config.tools).description.includes(example));
	for (const value of [0, -1, "", "css: ", "js:"]) {
		const r = await h.run(open, ["wait", value]);
		assert.equal(r.details.error?.execution, "not_executed");
		const message = r.content[0]?.text ?? "";
		assert.ok(message.includes(example));
		assert.match(message, /not a fixed sleep/);
		assert.doesNotMatch(message, /\.\./);
	}
	assert.equal(h.starts(), 0);
});

test("a numeric wait bounds page settling and ends with a preview", async () => {
	const h = setup({ waitedMs: 300 }, refs);
	const r = await h.run(["wait", 3000]);
	assert.partialDeepStrictEqual(h.calls[0]?.args, {
		kind: "idle",
		timeoutMs: 3000,
	});
	assert.match(r.content[0]?.text ?? "", /@r1 button Save/);
	const quoted = setup({}, refs);
	await quoted.run(["wait", "3000"]);
	assert.equal(quoted.calls[0]?.args.kind, "idle");
	const long = setup({}, refs);
	await long.run(["wait", 90_000]);
	assert.equal(long.calls[0]?.args.timeoutMs, 10_000);
});

test("a long wait yields the shared bridge and still honors its own limit", async () => {
	const miss = new BridgeError("timeout", "waiting for text x timed out");
	const h = setup(miss, miss, {}, refs);
	assert.equal((await h.run(["wait", "x", 5000])).isError, false);
	assert.deepEqual(
		h.calls.slice(0, 3).map((c) => c.args.timeoutMs),
		[2000, 2000, 1000],
	);
	const never = setup(miss, miss, miss, refs);
	const r = await never.run(["wait", "x", 5000]);
	assert.match(r.content[0]?.text ?? "", /text x timed out after 5000ms/);
});

test("an unmet wait still runs the reads that follow, never an input", async () => {
	const miss = new BridgeError("timeout", "waiting for text x timed out");
	const h = setup(miss, { mode: "text", text: "stock 19" });
	const r = await h.run(["wait", "x", 1000], ["text", "stock"]);
	assert.equal(r.isError, false);
	assert.equal(r.details.skipped, 1);
	assert.match(r.content[0]?.text ?? "", /step 1 not met: .*\nstock 19/);
	const blocked = setup(miss, refs);
	const stopped = await blocked.run(["wait", "x", 1000], ["read"], click);
	assert.equal(stopped.isError, true);
	assert.ok(blocked.calls.every((c) => c.action !== "page.click"));
});

test("wait preserves literal prefixes and digits, even when they resemble code", async () => {
	const h = setup({}, {}, {}, refs);
	const values = ["2025", "text:编号", "text:js:true"];
	const r = await h.run(...values.map((value) => ["wait", value, "1500"]));
	assert.equal(r.details.completed, values.length);
	assert.deepEqual(
		h.calls.slice(0, 3).map((c) => c.args),
		values.map((value) => ({
			kind: "text",
			value,
			timeoutMs: 1500,
			sessionKey: "test",
		})),
	);
});

test("a literal text: timeout explains the target without retrying or losing execution status", async () => {
	const timeout = new BridgeError(
		"timeout",
		"waiting for text text:编号 timed out after 5000ms",
		"unknown",
	);
	const h = setup(timeout, { ...refs, title: "Parent", url });
	const r = await h.run(["wait", "text:编号", 2000], ["tabs"], click);
	assert.equal(r.details.completed, 0);
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["page.waitFor", "page.snapshot"],
	);
	assert.equal(r.details.error?.execution, "unknown");
	assert.match(r.details.error.hint, /Condition not met/);
	assert.match(
		r.content[0]?.text ?? "",
		/page now: Parent https:\/\/example.org\n@r1 button Save/,
	);
	assert.match(r.content[0]?.text ?? "", /drop the text: prefix/);
	const plain = await setup(timeout).run(["wait", "编号", 2000]);
	assert.doesNotMatch(plain.details.error?.hint ?? "", /prefix/);
});

test("an unconfirmed gesture blocks further input until a separate read", async () => {
	const h = setup(new BridgeError("timeout", "lost", "unknown"), refs, {});
	await h.run(click);
	for (const steps of [[click], [["read"], click], [["go", url], click]]) {
		const r = await h.run(...steps);
		assert.equal(r.details.error?.execution, "not_executed");
		assert.match(r.content[0]?.text ?? "", /last click may have taken effect/);
	}
	assert.equal(h.calls.length, 1);
	assert.equal((await h.run(["read"])).isError, false);
	assert.equal((await h.run(click)).isError, false);
	assert.equal(h.calls.length, 3);
});

test("failed verification is not a failed input; check before another gesture", async () => {
	for (const failure of [
		[{ snapshotError: "lost document" }],
		[{}, new BridgeError("page_error", "lost document")],
		[
			{ changed: { added: 0, removed: 0, updated: 0 }, snapshot: refs },
			new BridgeError("page_error", "lost document"),
		],
	]) {
		const h = setup(
			...failure,
			new BridgeError("page_error", "still gone"),
			refs,
			{},
		);
		const result = await h.run(click, ["read"], click);
		assert.equal(result.details.completed, 1);
		assert.match(
			result.content[0]?.text ?? "",
			/step 2 page_error: lost document/,
		);
		assert.match(result.content[0]?.text ?? "", /click ran.*check/i);
		assert.equal((await h.run(click)).details.error?.execution, "not_executed");
		assert.equal((await h.run(["read"])).isError, true);
		assert.equal(
			(await h.run(["read"], click)).details.error?.execution,
			"not_executed",
		);
		assert.equal(h.calls.filter((c) => c.action === "page.click").length, 1);
		assert.equal((await h.run(["read"])).isError, false);
		assert.equal((await h.run(click)).isError, false);
	}
});

test("a failed automatic snapshot reports the sent click and prevents blind replay", async () => {
	const h = setup({ snapshotError: "dialog gone" }, refs, {});
	const result = await h.run(click);
	assert.equal(result.details.completed, 1);
	assert.match(result.content[0]?.text ?? "", /click ran.*check/i);
	assert.equal((await h.run(click)).details.error?.execution, "not_executed");
	assert.equal(h.calls.length, 1);
	assert.equal((await h.run(["read"])).isError, false);
	assert.equal((await h.run(click)).isError, false);
});

test("a check lost to the batch output limit cannot release a pending input", async () => {
	const h = setup(
		new BridgeError("timeout", "lost", "unknown"),
		refs,
		{ value: "a".repeat(5900) },
		{ value: "b".repeat(5900) },
		refs,
		{},
	);
	await h.run(click);
	const r = await h.run(["read"], ["eval", "a"], ["eval", "b"]);
	assert.equal(r.details.truncated, true);
	assert.doesNotMatch(r.content[0]?.text ?? "", /Save/);
	assert.equal((await h.run(click)).details.error?.execution, "not_executed");
	assert.equal((await h.run(["read"])).isError, false);
	assert.equal((await h.run(click)).isError, false);
});

test("a submitted action whose verification is displaced requires a separate check", async () => {
	for (const action of [[{ snapshot: refs }], [{}, refs]]) {
		const h = setup(
			...action,
			{ value: "a".repeat(5900) },
			{ value: "b".repeat(5900) },
			refs,
			{},
		);
		const r = await h.run(click, ["read"], ["eval", "a"], ["eval", "b"]);
		assert.equal(r.details.truncated, true);
		assert.doesNotMatch(r.content[0]?.text ?? "", /Save/);
		assert.match(r.content[0]?.text ?? "", /check.*separate/i);
		assert.equal((await h.run(click)).details.error?.execution, "not_executed");
		assert.equal((await h.run(["read"])).isError, false);
		assert.equal((await h.run(click)).isError, false);
	}
});

test("a complete final check still counts when older output is dropped", async () => {
	const h = setup(
		new BridgeError("timeout", "lost", "unknown"),
		{ value: "a".repeat(5900) },
		{ value: "b".repeat(5900) },
		refs,
		{},
	);
	await h.run(click);
	const result = await h.run(["eval", "a"], ["eval", "b"], ["read"]);
	assert.equal(result.details.truncated, true);
	assert.match(result.content[0]?.text ?? "", /Save/);
	assert.equal((await h.run(click)).isError, false);
});

test("a later failed query does not undo an already visible check", async () => {
	const h = setup(
		{ snapshot: refs },
		new BridgeError("page_error", "later error"),
		{},
	);
	const result = await h.run(click, ["read"], ["network"]);
	assert.equal(result.details.completed, 2);
	assert.match(result.content[0]?.text ?? "", /Save/);
	assert.equal((await h.run(click)).isError, false);
});

test("a missed recovery filter shows the actual page instead of echoing the guess", async () => {
	vi.useFakeTimers();
	try {
		const miss = { mode: "refs", tabId: 4, elements: [] };
		const page = {
			...refs,
			tabId: 4,
			elements: [{ ref: "s1", role: "alert", name: "Conflict 409" }],
		};
		const h = setup(
			new BridgeError("timeout", "lost", "unknown"),
			...Array(5).fill(miss),
			page,
			{},
		);
		await h.run(click);
		const pending = h.run(["read", "Success"]);
		await vi.runAllTimersAsync();
		const text = (await pending).content[0]?.text ?? "";
		assert.match(text, /Conflict 409/);
		assert.doesNotMatch(text, /Success/);
		assert.equal(h.calls.filter((c) => c.action === "page.click").length, 1);
		assert.equal((await h.run(click)).isError, false);
	} finally {
		vi.useRealTimers();
	}
});

test("a rejected gesture or an unmet wait does not block the next input", async () => {
	for (const error of [
		new BridgeError("page_error", "ref r1 is stale"),
		new BridgeError("aborted", "cancelled", "not_executed"),
	]) {
		const h = setup(error, {});
		await h.run(click);
		assert.equal((await h.run(click)).isError, false);
	}
	const lost = new BridgeError("timeout", "no result within 1ms", "unknown");
	const h = setup(lost, {});
	const r = await h.run(["wait", "x"]);
	assert.match(r.details.error?.hint ?? "", /Outcome unknown/);
	assert.equal(h.calls.length, 1);
	assert.equal((await h.run(click)).isError, false);
});

test("a matching old label cannot hide a new rejection outside the filter", async () => {
	const old = { ref: "a", role: "button", name: "Success history" };
	const notice = { ref: "s2", role: "alert", name: "Rejected: 409" };
	const changed = {
		added: 2,
		removed: 1,
		updated: 0,
		lines: [
			'+ s2 alert "Rejected: 409"',
			'+ r9 link "Other"',
			'- s1 status "Saved 17"',
		],
	};
	const h = setup(
		{ changed, snapshot: { ...refs, elements: [old] } },
		{ changed, snapshot: { ...refs, elements: [notice] } },
	);
	const first = await h.run(click, ["read", "Success"]);
	const text = first.content[0]?.text ?? "";
	assert.match(text, /Rejected: 409/);
	assert.match(text, /Success history/);
	assert.doesNotMatch(text, /Other|Saved 17/);
	const second = await h.run(click, ["read", "Rejected"]);
	assert.equal(second.content[0]?.text, "@s2 alert Rejected: 409");
	assert.equal(h.calls.length, 2);
});

test("snapshot failure keeps the earlier change even if the read was filtered", async () => {
	const changed = {
		added: 1,
		removed: 0,
		updated: 0,
		lines: ['+ s1 status "Queued 329"'],
	};
	for (const steps of [[click], [click, ["read", "Completed"]]]) {
		const h = setup({ changed, snapshotError: "storage error" });
		const r = await h.run(...steps);
		assert.match(r.content[0]?.text ?? "", /Queued 329/);
		assert.equal((await h.run(click)).details.error?.execution, "not_executed");
		assert.equal(h.calls.length, 1);
	}
});

test("a filtered miss after an action shows the page once, results first", async () => {
	vi.useFakeTimers();
	try {
		const miss = { mode: "refs", elements: [] };
		const status = { ref: "s1", role: "status", name: "Draft 813" };
		const page = { ...refs, title: "Form", url, elements: [ref, status] };
		const h = setup({ snapshot: miss }, ...Array(4).fill(miss), page);
		const pending = h.run(click, ["read", "Success"]);
		await vi.runAllTimersAsync();
		assert.equal(
			(await pending).content[0]?.text,
			"(no match)\npage now: Form https://example.org\n@s1 status Draft 813\n@r1 button Save",
		);
		assert.equal(h.calls.filter((c) => c.action === "page.click").length, 1);
	} finally {
		vi.useRealTimers();
	}
});

test("click followed by tabs keeps the result when no tab opened", async () => {
	const changed = {
		added: 1,
		removed: 0,
		updated: 0,
		lines: ["+ s1 status Draft 813"],
	};
	const h = setup({ changed, note: "no new tab" }, { tabs: [] });
	const r = await h.run(click, ["tabs"]);
	assert.equal(
		r.content[0]?.text,
		"no new tab\n+ @s1 status Draft 813\nno tabs",
	);
});

test("a missed network filter shows the latest requests; a lone boolean means since", async () => {
	const record = {
		id: "7.1",
		method: "POST",
		url: "https://a/sync",
		status: 409,
	};
	const h = setup(
		{ records: [], recent: [record] },
		{},
		{ records: [record] },
		{},
	);
	const miss = await h.run(["network", "api", true]);
	assert.match(
		miss.content[0]?.text ?? "",
		/^\(no match\); latest requests:\n7\.1 409 POST/,
	);
	assert.equal((await h.run(["network", true])).isError, false);
	assert.equal(h.calls[2]?.args.since, "action");
	assert.equal(h.calls[2]?.args.query, undefined);
});

test("reading the body by script becomes a text read, other scripts still run", async () => {
	const h = setup({ mode: "text", text: "评论" }, { value: "x" });
	const r = await h.run(
		["eval", "document.body.innerText.slice(0, 3000)"],
		["eval", "document.body.innerText.length"],
	);
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["page.snapshot", "page.evaluate"],
	);
	assert.match(r.content[0]?.text ?? "", /^评论/);
});

test("a final scroll waits for lazy content and reports it", async () => {
	const h = setup({
		changed: { added: 0, removed: 0, updated: 0, text: "第一条评论" },
	});
	const r = await h.run(["scroll", 3000]);
	assert.equal(h.calls[0]?.args.diffText, true);
	assert.ok(Number(h.calls[0]?.args.settleMs) > 0);
	assert.match(r.content[0]?.text ?? "", /\[new text\]\n第一条评论/);
});

test("a failed request brings its body; an unreadable body does not fail the list", async () => {
	const records = [
		{ id: "7.1", status: 200, method: "GET", url: "/ok" },
		{ id: "7.2", status: 500, method: "GET", url: "/api/workspaces" },
	];
	const h = setup({ records }, { responseBody: '{"code":"WS_1"}' });
	const r = await h.run(["network", "api"]);
	assert.match(r.content[0]?.text ?? "", /7\.2 body: {"code":"WS_1"}$/);
	assert.deepEqual(
		h.calls.map((c) => c.args.requestId),
		[undefined, "7.2"],
	);
	const lost = setup({ records }, new BridgeError("page_error", "gone"));
	const listed = await lost.run(["network"]);
	assert.equal(listed.isError, false);
	assert.match(listed.content[0]?.text ?? "", /500 GET .*\n7\.2 body unavail/);
});

test("a final click reports new text; one that navigates shows the new page", async () => {
	const h = setup({
		snapshot: refs,
		changed: {
			added: 1,
			removed: 0,
			updated: 0,
			lines: ["+ s1 alert Saved"],
			text: "late_0\nwent with Lantern",
		},
	});
	const r = await h.run(click);
	assert.equal(
		r.content[0]?.text,
		"+ @s1 alert Saved\n[new text]\nlate_0\nwent with Lantern",
	);
	assert.equal(h.calls[0]?.args.diffText, true);
	const moved = setup(
		{ navigated: true, snapshot: refs, changed: { added: 9 } },
		{ ...refs, title: "Results", url },
	);
	const shown = await moved.run(click);
	assert.match(shown.content[0]?.text ?? "", /^page now: Results/);
});

test("a pasted control line still resolves to its ref", async () => {
	const h = setup({});
	await h.run(["click", "@r1 button Save | North"], ["tabs"]);
	assert.equal(h.calls[0]?.args.ref, "r1");
	assert.equal((await setup().run(["click", "@ r1"])).isError, true);
});

test("a target that names a row offers the controls in that row", async () => {
	vi.useFakeTimers();
	try {
		const none = { mode: "refs", elements: [] };
		const row = { ...refs, elements: [{ ...ref, row: "SO-9 Ann Save" }] };
		const h = setup(...Array(5).fill(none), row);
		const pending = h.run(["click", "SO-9"]);
		await vi.runAllTimersAsync();
		const r = await pending;
		assert.match(
			r.content[0]?.text ?? "",
			/not found: SO-9; use @ref\n@r1 button Save \| SO-9 Ann Save/,
		);
		assert.equal(h.calls.at(-1)?.args.rows, true);
	} finally {
		vi.useRealTimers();
	}
});

test("a control named together with its row resolves in one call", async () => {
	const edit = { role: "button", name: "Edit" };
	const h = setup(
		{
			mode: "refs",
			elements: [
				{ ...edit, ref: "r1", context: "SO-9 Ann" },
				{ ...edit, ref: "r2", context: "SO-10 Bob" },
			],
		},
		{},
	);
	await h.run(["click", "Edit | SO-10"], ["tabs"]);
	assert.equal(h.calls[1]?.args.ref, "r2");
});

test("travel verbs work on their own; unknown verbs list the known ones", async () => {
	const h = setup(new BridgeError("page_error", "no history"));
	await h.run(["back"]);
	assert.equal(h.calls[0]?.action, "page.history");
	const r = await h.run(["press", "Enter"]);
	assert.match(r.content[0]?.text ?? "", /unknown verb "press".*\bkey\b/);
});

test("typing without a focused field is not reported as done", async () => {
	const h = setup({ focused: false });
	const r = await h.run(["type", "@a", "x", true]);
	assert.match(r.content[0]?.text ?? "", /no text field had the focus/);
	assert.ok(!r.content[0]?.text.includes("replacement sent"));
});

test("closing a dialog is not the result; wait for what follows", async () => {
	const gone = { added: 0, updated: 0, removed: 3, lines: ["- r9 dialog"] };
	const status = { ref: "s1", role: "status", name: "Archived 97" };
	const h = setup(
		{ changed: gone, snapshot: refs },
		{ ...refs, elements: [ref, status] },
	);
	const r = await h.run(["click", "@r9"], ["read"]);
	assert.match(r.content[0]?.text ?? "", /@s1 status Archived 97/);
});

test("replacement reports a verified value without echoing it", async () => {
	const h = setup({ fieldMatches: true }, { fieldMatches: false });
	const r = await h.run(
		["type", "@a", "private1", true],
		["type", "@b", "private2", true],
	);
	assert.equal(
		r.content[0]?.text,
		"step 1: value set as given\nstep 2: field holds a different value than given",
	);
});

test("argument errors show the call shape, also when the browser rejects them", async () => {
	const h = setup(new BridgeError("bad_args", "unknown key: Retrun"));
	for (const [step, shape] of [
		[["text", { limit: 200 }], '["text",filter?,offset?,limit?]'],
		[["type", "Name"], '["type",target,text,key?,replace?,perChar?]'],
		[["drag", "@r1"], '["drag",target,to]'],
		[["tabs", false], '["tabs"]'],
		[["scroll", "down"], '["scroll",dy,target?,dx?]'],
	] as const) {
		const r = await h.run(step);
		assert.ok(r.content[0]?.text.includes(shape), shape);
	}
	assert.equal(h.starts(), 0);
	const r = await h.run(["type", "@r1", "x", "Retrun"]);
	assert.match(r.details.error?.hint ?? "", /key\?,replace\?/);
});

test("a row match shows its row even for a single control", async () => {
	const edit = { ref: "r7", role: "link", name: "Edit", row: "PX-077 Ann" };
	const h = setup({ mode: "refs", elements: [edit] });
	const r = await h.run(["read", "Ann"]);
	assert.equal(r.content[0]?.text, "@r7 link Edit | PX-077 Ann");
	assert.equal(h.calls[0]?.args.rows, true);
});

test("click → network → console sees a delayed 409 and trace without replay", async () => {
	vi.resetModules();
	const { dispatch } = await import(extensionUrl("dispatch.js"));
	const h = setup();
	h.session.bridge.send = dispatch;
	vi.useFakeTimers();
	try {
		const source = { tabId: 4 };
		const requestId = "sync";
		const stub = stubChrome({
			storage: { "target.tabId.test": 4, "tabs.windowId.test": 1 },
			executeScript: () => [{ result: { ok: true, value: {} } }],
			send(method, params) {
				if (method === "Runtime.evaluate")
					return { result: { value: "visible" } };
				if (params.type !== "mouseReleased") return {};
				stub.emit(source, "Network.requestWillBeSent", {
					requestId: "noise",
					request: { url: "chrome-extension://private/content.js" },
					timestamp: 1,
				});
				stub.emit(source, "Network.requestWillBeSent", {
					requestId,
					request: { method: "POST", url: "https://a/sync" },
					timestamp: 1,
				});
				setTimeout(() => {
					stub.emit(source, "Network.responseReceived", {
						requestId,
						response: { status: 409 },
					});
					stub.emit(source, "Network.loadingFinished", {
						requestId,
						timestamp: 1.12,
					});
					stub.emit(source, "Runtime.consoleAPICalled", {
						type: "error",
						args: [{ value: "trace 431" }],
					});
				}, 120);
				return {};
			},
		});
		const pending = h.run(["click", "xy:10,20"], ["network"], ["console"]);
		await vi.advanceTimersByTimeAsync(1000);
		assert.equal(vi.getTimerCount(), 0);
		const result = await pending;
		assert.equal(result.details.completed, 3);
		assert.equal(
			result.content[0]?.text,
			"sync 409 POST https://a/sync 120ms\nerror trace 431",
		);
		assert.equal(
			stub.calls.filter((c) => c.params.type === "mouseReleased").length,
			1,
		);
	} finally {
		vi.useRealTimers();
		uninstallChrome();
	}
});

test("network only waits immediately after a successful same-tab click or Enter", async () => {
	const empty = { records: [] };
	const h = setup(empty, {}, empty, empty, { adopted: 8 }, empty, refs, empty);
	const network = ["network", "api", true];
	const r = await h.run(
		network,
		["key", "Enter"],
		network,
		network,
		click,
		network,
		["click", "Missing", true],
		network,
	);
	assert.equal(r.details.skipped, 1);
	assert.equal(r.details.completed, 7);
	assert.deepEqual(
		h.calls
			.filter((c) => c.action === "page.network.list")
			.map((c) => !!c.args.waitForAction),
		[false, true, false, false, false],
	);
});

test("network, console, inspection and CDP are composable with waits", async () => {
	const h = setup(
		{},
		{},
		{ records: [] },
		{ records: [] },
		{ status: 200 },
		{ element: { tag: "input" } },
		{ result: { ok: true } },
	);
	const r = await h.run(
		["wait", "css:#name"],
		["wait", "js:document.readyState"],
		["network", "api", true],
		["console"],
		["request", "42"],
		["inspect", "css:#name"],
		["cdp", "Page.enable"],
	);
	assert.equal(r.details.completed, 7);
	assert.partialDeepStrictEqual(h.calls[0]?.args, {
		kind: "selector",
		value: "#name",
	});
	assert.partialDeepStrictEqual(h.calls[1]?.args, {
		kind: "expression",
		value: "document.readyState",
	});
	assert.equal(h.calls[2]?.args.since, "action");
	assert.equal(h.calls[4]?.args.requestId, "42");
	assert.match(r.content[0]?.text ?? "", /input/);
});

test("validate every tuple and permission before I/O", async () => {
	const h = setup();
	h.session.config.tools.chrome_cdp.enabled = false;
	for (const last of [
		{ click: "X" },
		[],
		["constructor"],
		["click"],
		["click", "Buy", "yes"],
		["go", url, "unexpected"],
		["console", true],
		["network", "", true, true],
		["type", "", "wrong focus"],
		["type", "Search"],
		["open", "file:///a"],
		["text", "", -1],
		["tabs", false],
		["drag", "@r1"],
		["cdp", "Page.enable"],
		["click", "X", false, { sessionKey: "other" }],
	]) {
		const result = await h.run(["open", url], last);
		assert.equal(result.details.error?.class, "bad_args");
		assert.match(result.content[0]?.text ?? "", /^bad_args: step 2/);
	}
	assert.equal(h.starts(), 0);
});

test("a malformed filter rejects the whole batch and explains how to retry", async () => {
	const h = setup();
	for (const op of ["read", "text", "network"]) {
		for (const filter of [{}, [""], [], ["ok", " "], 7]) {
			const r = await h.run(["open", url], [op, filter]);
			assert.equal(r.details.completed, 0);
			assert.equal(r.details.error?.execution, "not_executed");
			assert.match(r.content[0]?.text ?? "", /^bad_args: step 2/);
			assert.match(r.content[0]?.text ?? "", /omit the filter/);
			assert.match(r.content[0]?.text ?? "", /No steps ran/);
		}
	}
	assert.equal(h.starts(), 0);
	const runtime = setup(new BridgeError("bad_args", "invalid from bridge"));
	const result = await runtime.run(["click", "@r1"]);
	assert.doesNotMatch(result.content[0]?.text ?? "", /No steps ran/);
	assert.equal(result.details.error?.execution, undefined);
});

test("a text excerpt is separate from controls and never causes a second fetch", async () => {
	const overview = {
		mode: "refs",
		elements: [{ ref: "h", role: "heading", name: "Schedule" }],
		summary: "Room A 12:30",
		truncated: true,
	};
	const h = setup(tab, overview, { snapshot: overview }, refs, {
		mode: "text",
		text: "body",
	});
	const preview = await h.run(["open", url]);
	assert.match(
		preview.content[0]?.text ?? "",
		/@h heading Schedule\n\[text\]\nRoom A 12:30/,
	);
	assert.match(preview.content[0]?.text ?? "", /\["text",/);
	const inline = await h.run(["scroll", 300], ["read"]);
	// A preview nobody asked for carries less text than an explicit read.
	const asked = h.calls[2]?.args.snapshot as { overview: number };
	const offered = Number(h.calls[1]?.args.overview);
	assert.ok(offered > 0 && offered < asked.overview);
	assert.match(inline.content[0]?.text ?? "", /\[text\]\nRoom A/);
	await h.run(["read", "Save"]);
	await h.run(["text"]);
	assert.equal(h.calls[3]?.args.overview, undefined);
	assert.equal(h.calls[4]?.args.overview, undefined);
	assert.equal(h.calls.length, 5);
});

test("preview only final navigation, preserve redirects and respect disabled reads", async () => {
	const h = setup(
		tab,
		refs,
		tab,
		{ mode: "text", text: "one", nextOffset: 20 },
		{ ...tab, url: "https://other.example" },
	);
	const preview = await h.run(["open", url]);
	assert.equal(preview.content[0]?.text, "4 First\n@r1 button Save");
	const page = await h.run(["go", url], ["text", ["one", "two"], 10, 10]);
	assert.ok(
		page.content[0]?.text.includes('one\n[next: ["text",["one","two"],20,10]]'),
	);
	assert.equal(h.calls[3]?.args.offset, 10);
	// A limit of a few characters is a misread unit, not a real page size.
	assert.equal(h.calls[3]?.args.limit, 500);
	h.session.config.tools.chrome_see.enabled = false;
	const r = await h.run(["go", url]);
	assert.match(r.content[0]?.text ?? "", /https:\/\/other.example/);
	assert.equal(h.calls.length, 5);
});

test("wait for late control and inline text, never repeat the gesture", async () => {
	const miss = {
		mode: "refs",
		tabId: 4,
		elements: [],
		hints: ['no element matched query "Found"'],
	};
	const h = setup(
		{ ...miss, text: "Save" },
		{ ...refs, tabId: 4 },
		{ snapshot: miss },
		{ ...miss, text: "Found 42", hints: [] },
	);
	const result = await h.run(
		["type", "Save", "007", "Enter", true],
		["read", "Found"],
	);
	assert.equal(result.content[0]?.text, "Found 42");
	assert.equal(result.details.completed, 2);
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["page.snapshot", "page.snapshot", "page.type", "page.snapshot"],
	);
	assert.partialDeepStrictEqual(h.calls[2]?.args, {
		ref: "r1",
		text: "007",
		key: "Enter",
		replace: true,
	});
});

test("do not click a partial label before the intended target mounts", async () => {
	const partial = { ref: "wrong", name: "Save a copy" };
	const h = setup(
		{ mode: "refs", elements: [partial] },
		{ mode: "refs", elements: [partial, ref] },
		{},
	);
	const result = await h.run(["click", "Save"]);
	assert.equal(result.isError, false);
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["page.snapshot", "page.snapshot", "page.click"],
	);
	assert.equal(h.calls[2]?.args.ref, "r1");
});

test("show context for duplicate controls but never treat it as a selector", async () => {
	const rows = {
		mode: "refs",
		elements: [
			{ ...ref, context: "North" },
			{ ...ref, ref: "r2", context: "South" },
			{ ...ref, name: "Cancel", ref: "r3", context: "Other" },
		],
	};
	const h = setup(rows, rows);
	const list = await h.run(["read"]);
	assert.equal(
		list.content[0]?.text,
		"@r1 button Save | North\n@r2 button Save | South\n@r3 button Cancel",
	);
	const result = await h.run(["click", "Save"]);
	assert.match(result.content[0]?.text ?? "", /ambiguous:[\s\S]*Save \| South/);
	assert.equal(h.calls.filter((c) => c.action === "page.click").length, 0);
});

test("unchanged inline text waits for the draft result without resubmitting", async () => {
	vi.useFakeTimers();
	try {
		const first = { mode: "text", tabId: 4, text: "Save" };
		const h = setup({ snapshot: first, textChanged: false }, first, first, {
			...first,
			text: "Saved 123",
		});
		const pending = h.run(click, ["text"]);
		await vi.runAllTimersAsync();
		assert.equal((await pending).content[0]?.text, "Saved 123");
		assert.equal(h.calls.filter((c) => c.action === "page.click").length, 1);
		const fast = setup({ snapshot: first, textChanged: true });
		assert.equal((await fast.run(click, ["text"])).details.completed, 2);
	} finally {
		vi.useRealTimers();
	}
});

test("replacement feedback never echoes input or claims an exact match", async () => {
	const changed = { added: 0, removed: 0, updated: 0 };
	const h = setup({ fieldChanged: true }, { fieldChanged: false, changed });
	const r = await h.run(
		["type", "@a", "private1", true],
		["type", "@b", "private2", true],
	);
	assert.equal(
		r.content[0]?.text,
		"step 1: field changed\nstep 2: field unchanged",
	);
});

test("a delayed status is evidence, not a reason to resubmit", async () => {
	const noChange = { added: 0, updated: 0, removed: 0 };
	const status = { ref: "s2", role: "status", name: "Saved 771" };
	const done = { ...refs, elements: [ref, status] };
	const h = setup(
		{ changed: noChange, snapshot: refs },
		done,
		{
			changed: { ...noChange, updated: 1, lines: ["~ r1 textbox filled"] },
			snapshot: refs,
		},
		done,
	);
	const click = await h.run(["click", "@r1"]);
	assert.equal(click.content[0]?.text, "@s2 status Saved 771");
	const type = await h.run(["type", "@r1", "abc", "Enter"], ["read"]);
	assert.equal(type.details.completed, 2);
	assert.equal(type.content[0]?.text, "@s2 status Saved 771\n@r1 button Save");
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["page.click", "page.snapshot", "page.type", "page.snapshot"],
	);
});

test("later controls do not displace a receipt already seen after the click", async () => {
	const h = setup(
		{
			snapshot: refs,
			changed: {
				added: 0,
				removed: 0,
				updated: 0,
				text: "Rejected: duplicate order 42",
			},
		},
		{ ...refs, elements: [ref, { ref: "b", role: "button", name: "Details" }] },
	);
	const result = await h.run(click);
	const text = result.content[0]?.text ?? "";
	assert.match(text, /Rejected: duplicate order 42/);
	assert.match(text, /Details/);
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["page.click", "page.snapshot"],
	);
});

test("a failed follow-up cannot erase earlier feedback or request another click", async () => {
	const h = setup(
		{
			snapshot: refs,
			changed: { added: 0, removed: 0, updated: 0, text: "Ticket 917 queued" },
		},
		new BridgeError("page_error", "page lost"),
	);
	const result = await h.run(click);
	assert.equal(result.details.completed, 1);
	assert.match(result.content[0]?.text ?? "", /Ticket 917 queued/);
	assert.equal((await h.run(click)).details.error?.execution, "not_executed");
	assert.equal(h.calls.length, 2);
});

test("a different tab cannot confirm the result of a navigation or adopted child", async () => {
	for (const feedback of [
		{ navigated: true, snapshot: { ...refs, tabId: 4 } },
		{ adopted: 4 },
	]) {
		const h = setup(feedback, { ...refs, tabId: 8, title: "Paid" });
		const r = await h.run(click);
		assert.equal(r.details.completed, 1);
		assert.match(r.content[0]?.text ?? "", /target changed/);
		assert.doesNotMatch(r.content[0]?.text ?? "", /Paid/);
		assert.equal((await h.run(click)).details.error?.execution, "not_executed");
	}
});

test("a recovery miss still shows the page before an unrelated tab list", async () => {
	vi.useFakeTimers();
	try {
		const miss = { mode: "refs", tabId: 4, elements: [] };
		const page = {
			...refs,
			tabId: 4,
			elements: [{ ref: "a", role: "alert", name: "Rejected 221" }],
		};
		const h = setup(
			new BridgeError("timeout", "lost", "unknown"),
			...Array(5).fill(miss),
			page,
			{ tabs: [tab] },
		);
		await h.run(click);
		const pending = h.run(["read", "Success"], ["tabs"]);
		await vi.runAllTimersAsync();
		const r = await pending;
		assert.equal(r.details.completed, 2);
		assert.match(r.content[0]?.text ?? "", /Rejected 221/);
	} finally {
		vi.useRealTimers();
	}
});

test("the fallback preview cannot verify a different tab", async () => {
	vi.useFakeTimers();
	try {
		const miss = { mode: "refs", tabId: 4, elements: [] };
		const h = setup(
			new BridgeError("timeout", "lost", "unknown"),
			...Array(5).fill(miss),
			{ ...refs, tabId: 8 },
		);
		await h.run(click);
		const pending = h.run(["read", "Receipt"]);
		await vi.runAllTimersAsync();
		const r = await pending;
		assert.equal(r.isError, true);
		assert.match(r.content[0]?.text ?? "", /target changed/);
		assert.equal((await h.run(click)).details.error?.execution, "not_executed");
	} finally {
		vi.useRealTimers();
	}
});

test("no observed response is neither a failed action nor proof of success", async () => {
	vi.useFakeTimers();
	try {
		const h = setup(
			{ snapshot: refs, changed: { added: 0, removed: 0, updated: 0 } },
			...Array(4).fill(refs),
		);
		const pending = h.run(click);
		await vi.runAllTimersAsync();
		const r = await pending;
		assert.equal(r.details.completed, 1);
		assert.match(r.content[0]?.text ?? "", /no visible response.*check/i);
		assert.equal(h.calls.filter((c) => c.action === "page.click").length, 1);
	} finally {
		vi.useRealTimers();
	}
});

test("failed automatic feedback reports the completed gesture; disabled reads never poll", async () => {
	const action = {
		changed: { added: 0, updated: 0, removed: 0 },
		snapshot: refs,
	};
	const h = setup(action, new BridgeError("page_error", "lost"), action);
	const fail = await h.run(["click", "@r1"]);
	assert.equal(fail.details.completed, 1);
	assert.match(
		fail.content[0]?.text ?? "",
		/^action feedback page_error: lost/,
	);
	h.session.config.tools.chrome_see.enabled = false;
	const next = await h.run(["click", "@r1"]);
	assert.equal(next.isError, false);
	assert.equal(h.calls[2]?.args.snapshot, undefined);
	assert.equal(h.calls.length, 3);
});

test("a preview failure does not erase successful navigation", async () => {
	const h = setup(tab, new BridgeError("page_error", "restricted"));
	const r = await h.run(["open", url]);
	assert.equal(r.details.completed, 1);
	assert.match(
		r.content[0]?.text ?? "",
		/^navigation preview page_error: restricted/,
	);
	assert.equal(h.session.target.get(), tab.id);
});

test("tab IDs and replacement without a submit key", async () => {
	const h = setup({ tabs: [tab] }, tab, {});
	const r = await h.run(["use", tab.id], ["type", "@r1", "hello", true]);
	assert.equal(r.details.completed, 2);
	assert.equal(h.calls[2]?.args.replace, true);
	assert.equal(h.calls[2]?.args.key, undefined);
});

test("null and numeric strings are read as intended, never in a required position", async () => {
	const paged = setup({ mode: "text", text: "x" }, { mode: "text", text: "x" });
	await paged.run(["text", null, 100, "800"], ["text", null, null, 900]);
	assert.partialDeepStrictEqual(paged.calls[0]?.args, {
		offset: 100,
		limit: 800,
	});
	assert.equal(paged.calls[0]?.args.query, undefined);
	assert.equal(paged.calls[1]?.args.limit, 900);
	const named = setup({}, {});
	await named.run(["type", "@r1", "new", "replace"], ["hover", "css:a", null]);
	assert.equal(named.calls[0]?.args.replace, true);
	assert.equal(named.calls[0]?.args.key, undefined);
	const h = setup({}, {});
	for (const last of [
		["type", "@r1", null, "Enter"],
		["type", null, "new"],
		["key", null],
		["click", null],
	]) {
		const result = await h.run(["click", "@r2"], last);
		assert.equal(result.details.error?.class, "bad_args");
	}
	assert.equal(h.starts(), 0);
	const result = await h.run(
		["type", "@r1", "new", null, true],
		["click", "@r2"],
	);
	assert.equal(result.details.completed, 2);
	assert.equal(h.calls[0]?.args.key, undefined);
	assert.equal(h.calls[0]?.args.replace, true);
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["page.type", "page.click"],
	);
});

test("bounded miss never echoes the query as evidence", async () => {
	vi.useFakeTimers();
	try {
		const miss = {
			mode: "refs",
			elements: [],
			hints: [
				'no element matched query "Found pi"',
				"1 cross-origin frame not inspected",
			],
		};
		const h = setup(...Array(5).fill(miss));
		const pending = h.run(["read", "Found pi"]);
		await vi.runAllTimersAsync();
		const r = await pending;
		assert.equal(h.calls.length, 5);
		assert.equal(
			r.content[0]?.text,
			"(no match)\n1 cross-origin frame not inspected",
		);
	} finally {
		vi.useRealTimers();
	}
});

test("stop on cancellation, changed tab, ambiguity or unknown outcome", async () => {
	const cancelled = setup({ mode: "refs" });
	const controller = new AbortController();
	cancelled.session.signal = controller.signal;
	const pending = cancelled.run(["click", "Save"]);
	await vi.waitFor(() => assert.equal(cancelled.calls.length, 1), {
		interval: 1,
	});
	controller.abort();
	assert.equal((await pending).details.error?.class, "aborted");
	assert.equal(cancelled.calls.length, 1);
	const switched = setup({ mode: "refs", tabId: 1 }, { ...refs, tabId: 2 });
	assert.match(
		(await switched.run(["click", "Save"])).content[0]?.text ?? "",
		/target changed/,
	);
	assert.equal(switched.calls.length, 2);
	const ambiguous = setup({ ...refs, elements: [ref, { ...ref, ref: "r2" }] });
	assert.match(
		(await ambiguous.run(["click", "Save"])).content[0]?.text ?? "",
		/ambiguous/,
	);
	assert.equal(ambiguous.calls.length, 1);
	const unknown = setup(new BridgeError("timeout", "lost", "unknown"));
	const r = await unknown.run(["click", "@r1"], ["read", "Found"]);
	assert.equal(r.details.error?.execution, "unknown");
	assert.equal(unknown.calls.length, 1);
});

test("compose uploads, network, inspection, eval and CDP", async () => {
	const h = setup(
		{},
		{ records: [] },
		{ element: { tag: "input" } },
		{ value: 2 },
		{ result: { ok: true } },
	);
	const params = { expression: "1+1" };
	const r = await h.run(
		["upload", ["test.txt"], "css:#file"],
		["network", "api", true],
		["inspect", "@r1"],
		["eval", "1+1"],
		["cdp", "Runtime.evaluate", params],
	);
	assert.equal(r.details.completed, 5);
	assert.deepEqual(h.calls[0]?.args.paths, ["test.txt"]);
	assert.equal(h.calls[1]?.args.since, "action");
	assert.deepEqual(h.calls[4]?.args.params, params);
});
