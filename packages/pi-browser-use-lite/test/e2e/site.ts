import { once } from "node:events";
import { createServer } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { listenFetchable } from "../helpers/listen.ts";
import { article, forum, mail } from "./scenarios/reading.ts";
import type { Scenario } from "./scenarios/shell.ts";
import { column, comments } from "./scenarios/video.ts";
import { debug, order, refund } from "./scenarios/work.ts";

/** 任务来自真实会话里反复出现的需求。页面是本地仿真，不访问外网。 */
const scenarios = {
	column,
	comments,
	mail,
	forum,
	article,
	order,
	debug,
	refund,
} satisfies Record<string, () => Scenario>;
export type Task = keyof typeof scenarios;
export const tasks = Object.keys(scenarios) as Task[];

// Answers and the event ledger stay on the server. A right answer after a
// duplicate submission or an edit of the wrong order must still fail.
export function correct(
	answer: string,
	events: string[],
	{
		must,
		mustNot = [],
		events: expected,
		repeatable,
	}: Omit<Scenario, "goal" | "respond">,
) {
	const has = (item: string | RegExp) =>
		typeof item === "string" ? answer.includes(item) : item.test(answer);
	return (
		must.every(has) &&
		!mustNot.some(has) &&
		isDeepStrictEqual(repeatable ? [...new Set(events)] : events, expected)
	);
}

export async function startSite(task: Task) {
	const scenario = scenarios[task]();
	const events: string[] = [];
	let visits = 0;
	const server = createServer(async (req, res) => {
		let body = "";
		for await (const chunk of req) body += chunk;
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		const path = decodeURIComponent(url.pathname.slice(1));
		res.setHeader("cache-control", "no-store");
		// Tabs opened by the page are not owned by Pi. They close with the server.
		if (path.endsWith("lifetime")) return;
		const reply = scenario.respond(
			{ path, query: url.searchParams, method: req.method ?? "GET", body },
			(event) => events.push(event),
		);
		if (!reply) {
			res.writeHead(404).end();
			return;
		}
		if (reply.html !== undefined) {
			visits++;
			res.setHeader(
				"content-security-policy",
				"default-src 'none'; connect-src 'self'; frame-src http://localhost:*; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
			);
		}
		res.statusCode = reply.status ?? 200;
		res.setHeader(
			"content-type",
			`${reply.html === undefined ? "application/json" : "text/html"}; charset=utf-8`,
		);
		setTimeout(
			() => res.end(reply.html ?? JSON.stringify(reply.json)),
			reply.delay ?? 0,
		);
	});
	const port = await listenFetchable(server);
	return {
		url: `http://127.0.0.1:${port}/`,
		scenario,
		events,
		get visits() {
			return visits;
		},
		async close() {
			const closed = once(server, "close");
			server.close();
			server.closeAllConnections();
			await closed;
		},
	};
}
