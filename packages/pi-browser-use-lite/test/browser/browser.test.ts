import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { buildConfig } from "../../src/config/validate.ts";
import { createTargetHolder } from "../../src/extension/target.ts";
import { type ActionName, BridgeError } from "../../src/protocol/index.ts";
import { browserTool } from "../../src/tools/browser/compact.ts";
import { runBrowser, type Session } from "../../src/tools/browser/run.ts";

function setup(...responses: unknown[]) {
	const calls: { action: ActionName; args: Record<string, unknown> }[] = [];
	let starts = 0;
	const session: Session = {
		config: buildConfig({}, ".", []),
		target: createTargetHolder(),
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
	const result = await h.run(open, ["text", ["price", "stock"], 3, 5]);
	assert.equal(result.isError, false);
	assert.match(result.content[0]?.text ?? "", /stock\n\[next offset=8\]/);
	assert.equal(h.calls.length, 5);
	assert.equal(h.calls.at(-1)?.args.offset, 3);
	assert.equal(h.calls.at(-1)?.args.limit, 5);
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
	assert.match(text, /"evidence"$/);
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
	assert.equal(h.calls[0]?.args.kind, "selector");
	assert.equal(h.calls[1]?.args.kind, "expression");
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
		for (const filter of [{}, [""], [], ["ok", " "], null]) {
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
	assert.equal(h.calls[1]?.args.overview, true);
	const inline = await h.run(["scroll", 300], ["read"]);
	assert.match(inline.content[0]?.text ?? "", /\[text\]\nRoom A/);
	assert.partialDeepStrictEqual(h.calls[2]?.args.snapshot, { overview: true });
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
	assert.match(page.content[0]?.text ?? "", /one\n\[next offset=20\]/);
	assert.equal(h.calls[3]?.args.offset, 10);
	assert.equal(h.calls[3]?.args.limit, 10);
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
	assert.equal(type.content[0]?.text, "@r1 button Save\n@s2 status Saved 771");
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["page.click", "page.snapshot", "page.type", "page.snapshot"],
	);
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

test("null skips only the optional submit key before a replacement flag", async () => {
	const h = setup({}, {});
	for (const last of [
		["type", "@r1", "new", null],
		["type", "@r1", null, "Enter"],
		["type", "@r1", "new", "Enter", null],
		["type", "@r1", "new", null, true, null],
		["key", null],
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
