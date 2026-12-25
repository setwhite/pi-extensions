import { randomInt } from "node:crypto";

/** 一次页面请求。`path` 不含开头的斜杠。 */
export interface Hit {
	path: string;
	query: URLSearchParams;
	method: string;
	body: string;
}

export interface Reply {
	html?: string;
	json?: unknown;
	status?: number;
	/** 模拟接口耗时。真实站点先出外壳，再填内容。 */
	delay?: number;
}

export interface Scenario {
	/** 用户原话的口吻，不提示操作步骤。 */
	goal: string;
	/** 回答必须逐条包含。答案只在页面请求到对应接口后才出现。 */
	must: (string | RegExp)[];
	/** 干扰项。出现即判错。 */
	mustNot?: (string | RegExp)[];
	/** 有副作用的任务必须与服务端记录完全一致。只读任务应为空。 */
	events: string[];
	/** 重做一次无害，例如为复现问题再登录一次。只要求至少发生过，不许有别的事件。 */
	repeatable?: boolean;
	respond(hit: Hit, record: (event: string) => void): Reply | undefined;
}

export const pick = <T>(items: readonly T[]) =>
	items[randomInt(items.length)] as T;
export const code = () => String(randomInt(100000, 1000000));
export const range = (n: number) => Array.from({ length: n }, (_, i) => i);
export const paged = <T>(items: T[], page: number, size: number) => ({
	items: items.slice((page - 1) * size, page * size),
	pages: Math.ceil(items.length / size),
	page,
});

const icon = '<svg width="16" height="16"><path d="M0 0h16v16"/></svg>';

/**
 * 真实站点的外壳：长导航、无名图标链接、插件提示、页脚。
 * 内容由 `script` 拉接口后填进 `#app`。
 */
export function shell({
	title,
	nav,
	search = "",
	aside = "",
	script,
	child = false,
}: {
	title: string;
	nav: string[];
	search?: string;
	aside?: string;
	script: string;
	/** 由页面打开的标签不归 Pi 管。服务关闭时让它自己关掉。 */
	child?: boolean;
}) {
	const links = nav
		.map((name, i) => `<li><a href="nav?spm=333.${i}">${name}</a></li>`)
		.join("");
	const icons = range(6)
		.map((i) => `<a class="icon" href="icon?spm=1.${i}">${icon}</a>`)
		.join("");
	const footer = [
		"关于我们",
		"联系我们",
		"用户协议",
		"隐私政策",
		"加入我们",
		"友情链接",
		"帮助中心",
		"侵权申诉",
		"廉正举报",
		"营业执照",
		"开放平台",
		"广告合作",
	]
		.map((name, i) => `<a href="about?i=${i}">${name}</a>`)
		.join(" ");
	return `<!doctype html><html lang="zh"><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;font:14px sans-serif}ul{padding:0;list-style:none}header ul{display:flex;gap:10px;flex-wrap:wrap}
.layout{display:flex;gap:20px;padding:0 20px}#app{flex:1;min-width:0}aside{width:220px}
.mask{position:fixed;inset:0;background:#0008;display:grid;place-items:center;z-index:9}.box{background:#fff;padding:20px;width:420px}</style>
<div class="adblock-tips">检测到您的页面展示可能受到浏览器插件影响，建议您将当前页面加入插件白名单，以保障您的浏览器使用体验～ <span>我知道了</span></div>
<header class="site-header"><ul>${links}</ul>${search}<div class="user">${icons}<button aria-label="消息">${icon}<span>99+</span></button><button>${icon}</button><a href="vip">大会员</a><a href="upload">投稿中心</a></div></header>
<div class="layout"><div id="app"><div class="skeleton"></div></div>${aside ? `<aside>${aside}</aside>` : ""}</div>
<footer>${footer}<p>网络文化经营许可证 沪网文〔2019〕3804-274号 违法和不良信息举报电话：4006262233</p></footer>
<script>
const app=document.getElementById("app");
const get=async(path,init)=>(await fetch(path,init)).json();
const param=(name,fallback="")=>new URLSearchParams(location.search).get(name)??fallback;
${child ? 'fetch("lifetime").then(()=>window.close(),()=>window.close());' : ""}
${script}
</script></html>`;
}
