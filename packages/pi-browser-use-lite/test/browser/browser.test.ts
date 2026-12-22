import assert from "node:assert/strict";
import { test } from "vitest";
import { buildConfig } from "../../src/config/validate.ts";
import { createTargetHolder } from "../../src/extension/target.ts";
import { type ActionName, BridgeError } from "../../src/protocol/index.ts";
import { runBrowser, type Session } from "../../src/tools/browser/run.ts";
import { browserTool } from "../../src/tools/browser/steps.ts";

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
const open = { open: "https://example.org" };
const tab = { id: 4, title: "First", url: open.open };
const ref = { ref: "r1", name: "Save", role: "button" };
const refs = { mode: "refs", elements: [ref] };
const click = { click: "@r1" };

test("invalid trailing input never opens a browser, including in disabled groups", async () => {
	const h = setup();
	h.session.config.tools.chrome_cdp.enabled = false;
	const properties = browserTool(h.session.config.tools).parameters.properties
		.steps.items.properties;
	assert.ok(!("cdp" in properties) && !("params" in properties));
	for (const step of [
		{},
		{ open: "file:///test" },
		{ click: "css:" },
		{ drag: "@r" },
		{ type: "x", key: false },
		{ go: "javascript:void 0" },
		{ scroll: 1, at: "xy:1,2" },
		{ click: "@x", eval: "2" },
		{ click: "x", sessionKey: "other" },
		{ read: [] },
		{ read: "x", offset: 2 },
		{ text: "", limit: 0 },
		{ cdp: "Page.enable" },
		{ wait: "x", timeout: 1e12 },
		{ type: "x", at: "xy:2," },
		{ optional: true },
		{ tabs: false },
		{ use: " " },
	]) {
		const result = await h.run(open, step);
		assert.equal(result.details.error?.class, "bad_args", JSON.stringify(step));
		assert.match(result.content[0]?.text ?? "", /^bad_args: step 2/);
	}
	assert.equal((await h.run(...Array(51).fill(click))).isError, true);
	assert.equal(h.starts(), 0);
});

test("open reads controls only when requested and supports paged text in one call", async () => {
	const h = setup(tab, tab, refs, tab, {
		mode: "text",
		text: "stock",
		nextOffset: 8,
	});
	assert.equal((await h.run(open)).isError, false);
	assert.deepEqual(
		h.calls.map((c) => c.action),
		["tab.new"],
	);
	const first = await h.run(open, { read: "" });
	assert.match(first.content[0]?.text ?? "", /@r1 button Save/);
	const result = await h.run(open, {
		text: ["price", "stock"],
		offset: 3,
		limit: 5,
	});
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
		{ type: "secret", at: "save", key: "Enter", replace: true },
		{ read: "Welcome" },
		{ eval: "2+2" },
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
	const optional = { click: "Save", optional: true };
	const h = setup({ mode: "refs", elements: [] }, refs);
	const result = await h.run(optional, { read: "" });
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
	const r = await h.run({ ...click, optional: true }, click);
	assert.equal(r.details.error?.execution, "unknown");
	assert.equal(h.calls.length, 1);
	const failed = setup({ snapshotError: "lost document" });
	const result = await failed.run(click, { read: "" }, click);
	assert.equal(result.details.completed, 1);
	assert.match(
		result.content[0]?.text ?? "",
		/step 2 page_error: lost document/,
	);
	assert.equal(failed.calls.length, 1);
});

test("numeric tab id never falls through to title; no foreign tab IDs passed through", async () => {
	const h = setup({ tabs: [{ ...tab, title: "2025" }] });
	const r = await h.run({ close: "2025" });
	assert.equal(r.details.error?.class, "tab_not_found");
	assert.equal(h.calls.length, 1);
	const own = setup({ tabs: [tab] }, tab, { tabs: [tab] }, { closed: 4 });
	assert.equal(
		(await own.run({ use: "First" }, { close: "4" })).isError,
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
	const r = await h.run({ text: "" }, { text: "" }, { eval: "x" }, click);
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
		{ hover: "css:#area" },
		{ drag: "xy:1,2", to: "@r2" },
		{ scroll: 42, at: "@r3" },
		{ upload: ["sample.txt"], at: "css:#file" },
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
		{ wait: "css:#name" },
		{ wait: "js:document.readyState" },
		{ network: "api", since: true, clear: true },
		{ console: true },
		{ request: "42" },
		{ inspect: "css:#name" },
		{ cdp: "Page.enable" },
	);
	assert.equal(r.details.completed, 7);
	assert.equal(h.calls[0]?.args.kind, "selector");
	assert.equal(h.calls[1]?.args.kind, "expression");
	assert.equal(h.calls[2]?.args.since, "action");
	assert.equal(h.calls[4]?.args.requestId, "42");
	assert.match(r.content[0]?.text ?? "", /input/);
});
