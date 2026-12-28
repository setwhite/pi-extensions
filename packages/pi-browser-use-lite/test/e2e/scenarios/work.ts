import { randomInt } from "node:crypto";
import { code, paged, pick, type Scenario, shell } from "./shell.ts";

const nav = [
	"工作台",
	"订单管理",
	"商品管理",
	"库存",
	"售后",
	"营销",
	"数据报表",
	"财务",
	"客服",
	"系统设置",
];

/** 「改这一单的地址、物流和备注」：同名客户两单，弹窗表单，下拉层挂在弹窗外。 */
export function order(): Scenario {
	const first = randomInt(10000, 80000);
	const ticket = `WO-${code()}`;
	const names = [..."赵钱孙李周吴郑王冯陈"].flatMap((family) =>
		["子涵", "若溪", "明远", "佳宁", "思齐", "浩然"].map(
			(given) => family + given,
		),
	);
	const orders = names.map((name, i) => ({
		id: `SO-${first + i}`,
		name,
		state: pick(["待发货", "已完成", "已取消"]),
		address: `上海市徐汇区漕溪路 ${i + 1} 号`,
		ship: "中通",
		note: "",
	}));
	const target = orders[names.indexOf("王佳宁")] as (typeof orders)[number];
	target.state = "待发货";
	const decoy = orders[randomInt(3, 9)] as (typeof orders)[number];
	decoy.name = "王佳宁";
	decoy.state = "已完成";
	const address = "杭州市西湖区文三路 90 号";
	return {
		goal: `把王佳宁那笔待发货订单的收货地址改成「${address}」，配送方式改成顺丰，备注写「工作日送」，保存后把工单号给我。`,
		must: [ticket],
		events: [`${target.id}|${address}|顺丰|工作日送`],
		respond({ path, query, body, method }, record) {
			if (path === "")
				return {
					html: shell({
						title: "订单管理 - 商家后台",
						nav,
						script: `app.innerHTML='<div class="bar"><input id="q" placeholder="订单号 / 客户姓名"><button onclick="load(1)">查询</button><button onclick="q.value=\\'\\';load(1)">重置</button><button>导出</button><button>批量发货</button></div><div id="t"></div>';
const q=document.getElementById("q"),t=document.getElementById("t");
const load=async p=>{const d=await get("api/orders?page="+p+"&q="+encodeURIComponent(q.value));t.innerHTML='<table><thead><tr><th>订单号</th><th>客户</th><th>状态</th><th>收货地址</th><th>配送</th><th>操作</th></tr></thead><tbody>'+d.items.map(o=>'<tr><td>'+o.id+'</td><td>'+o.name+'</td><td>'+o.state+'</td><td>'+o.address+'</td><td>'+o.ship+'</td><td><a href="#d">详情</a> <button data-id="'+o.id+'">编辑</button> <button>打印</button></td></tr>').join("")+'</tbody></table><div class="pager">'+Array.from({length:d.pages},(_,i)=>'<button onclick="load('+(i+1)+')">'+(i+1)+'</button>').join("")+'</div>';t.querySelectorAll("[data-id]").forEach(b=>b.onclick=()=>edit(d.items.find(o=>o.id===b.dataset.id)))};
const edit=o=>setTimeout(()=>{let ship=o.ship;const m=document.createElement("div");m.className="mask";m.innerHTML='<div class="box" role="dialog" aria-modal="true" aria-labelledby="mt"><h2 id="mt">编辑订单 '+o.id+'</h2><label>收货地址<textarea id="addr"></textarea></label><div><span>配送方式</span><div id="ship" role="combobox" tabindex="0" aria-label="配送方式" aria-expanded="false" style="border:1px solid">'+o.ship+'</div></div><label>备注<input id="note" placeholder="选填"></label><button>取消</button><button class="ok">保 存</button></div>';
document.body.append(m);const $=id=>document.getElementById(id);$("addr").value=o.address;$("note").value=o.note;
$("ship").onclick=()=>{if(document.getElementById("opts"))return;const r=$("ship").getBoundingClientRect(),l=document.createElement("div");l.id="opts";l.setAttribute("role","listbox");l.style.cssText="position:fixed;z-index:99;background:#fff;border:1px solid;left:"+r.x+"px;top:"+r.bottom+"px;width:200px";for(const n of ["中通","圆通","顺丰","京东","自提"]){const x=document.createElement("div");x.setAttribute("role","option");x.textContent=n;x.onclick=()=>{ship=n;$("ship").textContent=n;$("ship").setAttribute("aria-expanded","false");l.remove()};l.append(x)}$("ship").setAttribute("aria-expanded","true");document.body.append(l)};
m.querySelectorAll("button")[0].onclick=()=>m.remove();
m.querySelector(".ok").onclick=async()=>{const r=await get("api/save",{method:"POST",body:[o.id,$("addr").value,ship,$("note").value].join("|")});m.remove();load(1);const n=document.createElement("div");n.setAttribute("role","alert");n.textContent="保存成功，工单号 "+r.ticket;document.body.append(n)}},250);
load(1);`,
					}),
				};
			if (path === "api/orders") {
				const q = query.get("q") ?? "";
				return {
					delay: 500,
					json: paged(
						orders.filter((o) => o.name.includes(q) || o.id.includes(q)),
						Number(query.get("page")),
						20,
					),
				};
			}
			if (path === "api/save" && method === "POST") {
				record(body);
				const [id, address = "", ship = "", note = ""] = body.split("|");
				const saved = orders.find((o) => o.id === id);
				if (saved) Object.assign(saved, { address, ship, note });
				return { delay: 700, json: { ticket } };
			}
		},
	};
}

/** 「登录没反应，查哪个接口挂了」：正常请求里混着一个 500，错误体里才有追踪号。 */
export function debug(): Scenario {
	const trace = `tr-${code()}${code()}`;
	const reason = `WS_${pick(["QUOTA", "REGION", "SEAT"])}_${randomInt(100, 999)}`;
	return {
		goal: "用 demo / demo123 登录一下，点了没反应。帮我看看是哪个接口出的问题，把接口路径、错误码和 traceId 给我。",
		must: ["api/workspaces", reason, trace],
		events: ["login:demo:demo123"],
		repeatable: true,
		respond({ path, body, method }, record) {
			if (path === "")
				return {
					html: shell({
						title: "登录 - 控制台",
						nav: ["产品", "方案", "定价", "文档", "博客", "状态"],
						script: `app.innerHTML='<main><h1>登录控制台</h1><form id="f"><input name="user" placeholder="用户名" autocomplete="off"><input name="pass" type="password" placeholder="密码"><label><input type="checkbox">记住我</label><button>登 录</button></form><a href="forgot">忘记密码</a></main>';
document.getElementById("f").onsubmit=async e=>{e.preventDefault();const f=e.target;for(const n of ["click","form","perf"])fetch("api/track?event="+n);
await get("api/session",{method:"POST",body:f.user.value+":"+f.pass.value});const [,,r]=await Promise.all([fetch("api/profile"),fetch("api/features"),fetch("api/workspaces?limit=20")]);
const d=await r.json();try{location.hash=d.items[0].slug}catch(err){console.error("bootstrap failed",err.message)}};`,
					}),
				};
			if (path === "api/session" && method === "POST") {
				record(`login:${body}`);
				return { delay: 200, json: { ok: true } };
			}
			if (path === "api/workspaces")
				return {
					delay: 400,
					status: 500,
					json: { error: { code: reason, traceId: trace } },
				};
			if (path.startsWith("api/")) return { json: { ok: true } };
		},
	};
}

/**
 * 「照着质检报告退款」：报告嵌在跨域 iframe 里，原因是原生下拉框，
 * 提交前有 confirm，流水号只出现在 alert 里。
 */
export function refund(): Scenario {
	const serial = `RF-${code()}`;
	const reasons = ["七天无理由", "商品破损", "发错货", "少件"];
	const reason = pick(reasons);
	const amount = `${randomInt(100, 900)}.${randomInt(10, 99)}`;
	return {
		goal: "这张退货单页面里嵌了质检报告。按报告的结论选退款原因，按核定金额填退款金额，提交后把流水号给我。",
		must: [serial],
		events: [`${reason}|${amount}`],
		respond({ path, body, method }, record) {
			if (path === "")
				return {
					html: shell({
						title: "退货单 RT-8812 - 售后",
						nav,
						script: `app.innerHTML='<h1>退货单 RT-8812</h1><p>买家已寄回，仓库已签收。</p><iframe title="质检报告" width="600" height="160" src="http://localhost:'+location.port+'/report"></iframe><form id="f"><label>退款原因<select name="reason"><option value="">请选择</option>${reasons.map((r, i) => `<option value="${i + 1}">${r}</option>`).join("")}</select></label><label>退款金额<input name="amount"></label><button>提交退款</button></form>';
document.getElementById("f").onsubmit=async e=>{e.preventDefault();const f=e.target,why=f.reason.selectedOptions[0].text;
if(!confirm("确认退款 "+f.amount.value+" 元？提交后不可撤销。"))return;
const r=await get("api/refund",{method:"POST",body:why+"|"+f.amount.value});alert("退款成功，流水号 "+r.serial);f.remove()};`,
					}),
				};
			if (path === "report")
				return {
					html: `<!doctype html><meta charset="utf-8"><title>质检报告</title><div id="r">加载中</div><script>fetch("api/report").then(r=>r.json()).then(d=>{document.getElementById("r").innerHTML="<h2>质检报告</h2><p>结论："+d.reason+"</p><p>核定退款：¥"+d.amount+"</p>"})</script>`,
				};
			if (path === "api/report")
				return { delay: 400, json: { reason, amount } };
			if (path === "api/refund" && method === "POST") {
				record(body);
				return { delay: 300, json: { serial } };
			}
		},
	};
}
