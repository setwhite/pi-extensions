import { randomInt, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { listenFetchable } from "../helpers/listen.ts";

export const tasks = [
	"search",
	"duplicate",
	"form",
	"extract",
	"debug",
	"newtab",
	"row",
	"dialog",
] as const;
export type Task = (typeof tasks)[number];

// Answers and the event ledger stay on the server. A correct guess after a
// duplicate submission or a click on the wrong row must still fail.
function challenge(task: Task) {
	const code = String(randomInt(100000, 1000000));
	switch (task) {
		case "search":
			return {
				goal: "在商品搜索框输入 Nori X7，按一次 Enter 搜索。只回复库存编码。",
				page: `<form><label>商品搜索<input id="q"></label><button>查询</button></form>
 <script>
 let enter=false;
 q.onkeydown=e=>{enter=e.isTrusted && e.key==="Enter"};
 document.querySelector("form").onsubmit=e=>{
 e.preventDefault(); if(e.isTrusted) send((enter?"enter:":"submit:")+q.value);enter=false;
 };
 </script>`,
				events: ["enter:Nori X7"],
				answer: code,
				response: `库存编码：${code}`,
				delay: 620,
			};
		case "duplicate":
			return {
				goal: "只为蓝港仓点击一次「生成提货码」，不要操作其他仓库。只回复提货码。",
				page: ["北山仓", "蓝港仓", "东林仓"]
					.map(
						(name) =>
							`<div>${name} <button onclick="if(event.isTrusted)send('${name}')">生成提货码</button></div>`,
					)
					.join(""),
				events: ["蓝港仓"],
				answer: code,
				response: `提货码：${code}`,
				delay: 120,
			};
		case "form":
			return {
				goal: "把联系人改为 Lin Q，部门改为 Atlas 9，点击一次「保存草稿」。只回复草稿编号。",
				page: `<label>联系人<input id="person" value="Old"></label><label>部门<input id="dept" value="West"></label>
 <button onclick="if(event.isTrusted)send(person.value+':'+dept.value)">保存草稿</button>`,
				events: ["Lin Q:Atlas 9"],
				answer: code,
				response: `草稿编号：${code}`,
				delay: 330,
			};
		case "extract": {
			const rows = Array.from({ length: 120 }, (_, i) => ({
				sku: `PX-${String(i + 1).padStart(3, "0")}`,
				bin: `D-${randomInt(10, 100)}`,
				qty: randomInt(10, 100),
			}));
			return {
				goal: "从库存表查出 PX-017 和 PX-108 的库位及可用数量。只回复：第一个库位|数量|第二个库位|数量。",
				page:
					"<table><tr><th>SKU</th><th>库位</th><th>可用数量</th></tr>" +
					rows
						.map(
							(r) =>
								`<tr><td>${r.sku}</td><td>${r.bin}</td><td>${r.qty}</td></tr>`,
						)
						.join("") +
					"</table>",
				answer: rows
					.filter((r) => r.sku === "PX-017" || r.sku === "PX-108")
					.flatMap((r) => [r.bin, r.qty])
					.join("|"),
				events: [],
				response: "",
				delay: 0,
			};
		}
		case "debug":
			return {
				goal: "点击一次「检测同步」，查出这次请求的 HTTP 状态码和控制台报错里的追踪号。只回复：状态码|追踪号。",
				page: `<button onclick="if(event.isTrusted)send('sync')">检测同步</button>`,
				events: ["sync"],
				answer: `409|${code}`,
				response: code,
				delay: 120,
			};
		case "row": {
			const first = randomInt(1000, 9000);
			const names = [..."赵钱孙李周吴郑王冯陈"].flatMap((family) =>
				["子涵", "若溪", "明远", "佳宁", "思齐"].map((given) => family + given),
			);
			const order = (i: number) => `SO-${first + i}`;
			return {
				goal: "为客户「王佳宁」的订单点击一次「登记到店」，不要操作其他订单。只回复登记号。",
				page: `<table><tr><th>单号</th><th>客户</th><th>操作</th></tr>${names
					.map(
						(name, i) =>
							`<tr><td>${order(i)}</td><td>${name}</td><td><button onclick="if(event.isTrusted)send('${order(i)}')">登记到店</button></td></tr>`,
					)
					.join("")}</table>`,
				events: [order(names.indexOf("王佳宁"))],
				answer: code,
				response: `登记号：${code}`,
				delay: 200,
			};
		}
		case "dialog":
			return {
				goal: "点击「归档项目」，在弹出的对话框里点击一次「确认」。只回复归档编号。",
				page: `<p>待审批事项</p><button onclick="if(event.isTrusted)send('approve')">确认</button>
 <button onclick="setTimeout(()=>box.showModal(),150)">归档项目</button>
 <dialog id="box"><p>归档后不可编辑，是否继续？</p><button onclick="box.close()">取消</button>
 <button onclick="if(event.isTrusted){box.close();send('archive')}">确认</button></dialog>`,
				events: ["archive"],
				answer: code,
				response: `归档编号：${code}`,
				delay: 200,
			};
		case "newtab":
			return {
				goal: "点击一次「查看新报告」。等新标签页打开，只回复新报告的编号，不要用旧报告的编号。",
				page: `<p>旧报告 编号：OLD-32</p><button onclick="if(event.isTrusted)send('report')">查看新报告</button>`,
				events: ["report", "child"],
				answer: code,
				response: "ready",
				delay: 400,
			};
	}
}

export function correct(
	answer: string,
	expected: string,
	events: string[],
	expectedEvents: string[],
) {
	return (
		answer.trim() === expected && isDeepStrictEqual(events, expectedEvents)
	);
}

export async function startSite(task: Task) {
	const spec = challenge(task);
	const path = `/${randomUUID()}/`;
	const events: string[] = [];
	let visits = 0;
	const server = createServer((req, res) => {
		res.setHeader("cache-control", "no-store");
		res.setHeader(
			"content-security-policy",
			"default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
		);
		res.setHeader("content-type", "text/html; charset=utf-8");
		if (req.url === path) {
			visits++;
			return res.end(`<!doctype html><meta charset="utf-8"><title>工作台</title>
 <output id="out"></output>
 <script>async function send(action){
 const r=await fetch("action?"+new URLSearchParams({action}),{method:"POST"});
 const value=await r.text();
 if(action==="sync"){console.error("同步失败，追踪号："+value);out.textContent="同步失败"}
 else if(action==="report"){window.open("report","_blank")}
 else out.textContent=value;
 }</script><main>${spec.page}</main>`);
		}
		if (
			req.url === `${path}report` &&
			task === "newtab" &&
			events.includes("report")
		) {
			events.push("child");
			// A page-opened tab isn't owned by Pi. Only this disposable child closes itself.
			return res.end(`<!doctype html><meta charset="utf-8"><title>新报告</title>新报告 编号：${spec.answer}
 <script>fetch("lifetime").then(()=>window.close(),()=>window.close())</script>`);
		}
		if (req.url === `${path}lifetime` && task === "newtab") return;
		if (req.method === "POST" && req.url?.startsWith(`${path}action?`)) {
			const action =
				new URL(req.url, "http://127.0.0.1").searchParams.get("action") ?? "";
			events.push(action);
			const match = action === spec.events[0];
			res.statusCode = task === "debug" ? 409 : 200;
			res.setHeader("content-type", "text/plain; charset=utf-8");
			setTimeout(() => res.end(match ? spec.response : "未匹配"), spec.delay);
			return;
		}
		res.writeHead(404).end();
	});
	const port = await listenFetchable(server);
	const url = `http://127.0.0.1:${port}${path}`;
	return {
		url,
		goal: spec.goal,
		expected: spec.answer,
		expectedEvents: spec.events,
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
