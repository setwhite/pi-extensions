// pnpm --dir packages/pi-browser-use-lite exec node test/browser/edge.mjs
// Compare the opt-in chrome_* baseline with the default browser tool.
// Pipe stdout to tokens.py for o200k_base counts. Only local, disposable pages.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Bridge } from "../../src/bridge/index.ts";
import { HOST_VERSION, loadConfig } from "../../src/config/index.ts";
import { createTargetHolder } from "../../src/extension/target.ts";
import { browserTool } from "../../src/tools/browser/compact.ts";
import { runBrowser } from "../../src/tools/browser/run.ts";
import { createExecutors } from "../../src/tools/exec/index.ts";
import { buildSurface } from "../../src/tools/index.ts";

const temp = await mkdtemp(join(tmpdir(), "browser-ab-"));
const bridge = new Bridge({ port: 0, hostVersion: HOST_VERSION });
const config = loadConfig(temp);
const site = createServer((req, res) => {
	res.writeHead(200, {
		"Content-Type": "text/html; charset=utf-8",
		"Cache-Control": "no-store",
	});
	res.end(`<!doctype html><title>Catalog</title><meta name="sku" content="sample-42">
 <form onsubmit="event.preventDefault(); setTimeout(()=>document.querySelector('output').textContent='Found '+document.querySelector('input').value,80)">
 <input aria-label="Search"><button>Go</button></form>
 <output>Ready</output>
 <button onclick="document.querySelector('output').textContent='Price: $42'">Quote</button>
 <button>Copy</button><button>Copy</button>
 <main><p>Shipping: next day</p><p>Stock: 19</p></main>
 ${
		req.url === "/late"
			? `<script>setTimeout(() => {
  const b = document.createElement("button"); b.textContent = "Late";
  b.onclick = () => document.querySelector("output").textContent = "Completed once";
  document.body.append(b);
 },500)</script>`
			: ""
 }`);
});
let child;
const report = {};
function surface(tools) {
	return JSON.stringify(
		tools.map(({ name, description, parameters, promptGuidelines }) => ({
			name,
			description,
			parameters,
			...(promptGuidelines?.length && { promptGuidelines }),
		})),
	);
}
report.old = surface(buildSurface(config.tools, config.guidance));
report.new = surface([browserTool(config.tools)]);
report.samples = [];
try {
	await bridge.start();
	site.listen(0, "127.0.0.1");
	await once(site, "listening");
	const url = `http://127.0.0.1:${site.address().port}/`;
	const extension = join(temp, "extension");
	await cp(new URL("../../browser-extension/", import.meta.url), extension, {
		recursive: true,
	});
	const file = join(extension, "background", "transport.js");
	const original = await readFile(file, "utf8");
	const isolated = original.replace(
		"DEFAULT_PORT = 17_318;",
		`DEFAULT_PORT = ${new URL(bridge.status().url).port};`,
	);
	if (isolated === original) throw new Error("cannot isolate port");
	await writeFile(file, isolated);
	child = spawn(
		process.env.BROWSER_BIN ??
			"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
		[
			"--headless=new",
			"--no-first-run",
			"--disable-background-networking",
			"--disable-sync",
			"--no-default-browser-check",
			"--disable-component-update",
			`--user-data-dir=${join(temp, "profile")}`,
			`--disable-extensions-except=${extension}`,
			`--load-extension=${extension}`,
			"about:blank",
		],
		{ stdio: ["ignore", "ignore", "pipe"] },
	);
	let stderr = "";
	child.stderr.on("data", (data) => {
		stderr = (stderr + data).slice(-1000);
	});
	await once(child, "spawn");
	if (!(await bridge.waitForFirstPoll(12000)).connected)
		throw new Error(`No companion poll: ${stderr}`);
	const tab = (params) => ["chrome_tab", params];
	const act = (params) => ["chrome_act", params];
	const batch = (...steps) => act({ action: "batch", steps });
	const navigate = { action: "navigate", url };
	const submit = { action: "type", label: "Search", text: "pi", key: "Enter" };
	const wait = {
		action: "wait",
		kind: "text",
		value: "Found pi",
		see: { query: "Found pi" },
	};
	const search = [
		["type", "Search", "pi", "Enter"],
		["wait", "Found pi"],
		["read", "Found pi"],
	];
	const sku = "document.querySelector('meta[name=sku]').content";
	const tasks = [
		["open-only", [tab({ action: "new", url })], [["open", url]], /Catalog/],
		[
			"open+controls",
			[tab({ action: "new", url, see: "refs" })],
			[["open", url], ["read"]],
			/Search/,
		],
		[
			"new+search",
			[tab({ action: "new", url }), batch(submit, wait)],
			[["open", url], ...search],
			/Found pi/,
		],
		[
			"navigate+search",
			[batch(navigate, submit, wait)],
			[["go", url], ...search],
			/Found pi/,
		],
		[
			"quote",
			[
				batch(navigate, {
					action: "click",
					label: "Quote",
					see: { query: "Price" },
				}),
			],
			[
				["go", url],
				["click", "Quote"],
				["read", "Price"],
			],
			/Price: \$42/,
		],
		[
			"body",
			[act({ ...navigate, see: { mode: "text", query: "Shipping" } })],
			[
				["go", url],
				["text", "Shipping"],
			],
			/Shipping: next day/,
		],
		[
			"new+eval",
			[tab({ action: "new", url }), act({ action: "eval", js: sku })],
			[
				["open", url],
				["eval", sku],
			],
			/sample-42/,
		],
		[
			"ambiguous",
			[batch(navigate, { action: "click", label: "Copy" })],
			[
				["go", url],
				["click", "Copy"],
			],
			/matches 2|ambiguous/,
			true,
		],
		[
			"async",
			[batch(navigate, { ...submit, see: wait.see })],
			[["go", url], search[0], search[2]],
			/Found pi/,
		],
		[
			"late",
			[
				batch(
					{ ...navigate, url: `${url}late` },
					{ action: "wait", kind: "text", value: "Late" },
					{
						action: "click",
						label: "Late",
						see: { mode: "text", query: "Completed once" },
					},
				),
			],
			[
				["go", `${url}late`],
				["click", "Late"],
				["text", "Completed once"],
			],
			/Completed once/,
		],
	];
	for (let pass = 0; pass < 3; pass++) {
		for (const [
			task,
			baseline,
			steps,
			expected,
			expectError = false,
		] of tasks) {
			for (const version of pass % 2 ? ["new", "old"] : ["old", "new"]) {
				const sessionKey = `test-${version}-${pass}-${task}`;
				const call = (steps) => ["browser", { steps }];
				const calls = version === "old" ? [...baseline] : [call(steps)];
				const commands = [];
				const deps = {
					config,
					target: createTargetHolder(),
					bridge: {
						start: () => bridge.start(),
						waitForFirstPoll: (ms) => bridge.waitForFirstPoll(ms),
						send(action, ...args) {
							commands.push(action);
							return bridge.send(action, ...args);
						},
					},
				};
				const sample = {
					task,
					pass,
					version,
					commands,
					turns: 0,
					input: [],
					output: [],
					passed: false,
				};
				report.samples.push(sample);
				const old = createExecutors(deps);
				try {
					// A new-tab task must preserve an existing page. Setup and
					// verification are outside the measured tool calls for both versions.
					const preserve = task.startsWith("new+") || task.startsWith("open");
					const initial = preserve
						? await bridge.send("tab.new", {
								sessionKey,
								url: `${url}keep`,
								timeoutMs: 15000,
							})
						: undefined;
					let failed = false;
					for (const [tool, params] of calls) {
						sample.turns++;
						sample.input.push(
							JSON.stringify({ name: tool, arguments: params }),
						);
						const result = tool.startsWith("chrome_")
							? await old.execute(tool, params, sessionKey)
							: await runBrowser({ ...deps, sessionKey }, params);
						const reply = result.content[0].text;
						sample.output.push(reply);
						const error = !!(result.isError || result.details?.error);
						if (
							sample.turns === 1 &&
							task === "async" &&
							!error &&
							/no element matched query|\(no match\)/.test(reply)
						) {
							calls.push(version === "old" ? act(wait) : call(search.slice(1)));
						}
						if (
							sample.turns === 1 &&
							version === "new" &&
							task === "late" &&
							error &&
							/not found: Late/.test(reply) &&
							!commands.includes("page.click")
						) {
							calls.push(call([["wait", "Late"], ...steps.slice(1)]));
							continue;
						}
						if (error) {
							failed = true;
							break;
						}
					}
					const after = preserve
						? await bridge.send("tab.list", { sessionKey })
						: undefined;
					sample.passed =
						(!preserve ||
							(after.tabs.some(
								(t) => t.id === initial.id && t.url === `${url}keep`,
							) &&
								after.tabs.some(
									(t) => t.id === after.targetId && t.url === url,
								))) &&
						failed === expectError &&
						expected.test(sample.output.at(-1)) &&
						!sample.output.at(-1).includes("no element matched query") &&
						(task !== "async" ||
							commands.filter((c) => c === "page.type").length === 1) &&
						(task !== "late" ||
							commands.filter((c) => c === "page.click").length === 1) &&
						(!expectError || !commands.includes("page.click")) &&
						(!task.endsWith("search") ||
							(commands.includes("page.waitFor") &&
								commands.at(-1) === "page.snapshot"));
				} catch (error) {
					sample.output.push(String(error));
				} finally {
					await bridge.send(
						"automation.cleanup",
						{ sessionKey, closeOwnTabs: true },
						{ timeoutMs: 5000 },
					);
				}
				if (!sample.passed) {
					process.exitCode = 1;
					console.error(sample);
				}
			}
		}
	}
	console.log(JSON.stringify(report));
} finally {
	if (child?.pid && child.exitCode === null) {
		const done = once(child, "exit");
		child.kill();
		await done;
	}
	site.close();
	await bridge.stop();
	await rm(temp, {
		recursive: true,
		force: true,
		maxRetries: 10,
		retryDelay: 250,
	});
}
