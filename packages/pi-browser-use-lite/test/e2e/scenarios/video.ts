import { randomInt } from "node:crypto";
import { code, paged, pick, range, type Scenario, shell } from "./shell.ts";

const nav = [
	"首页",
	"番剧",
	"直播",
	"游戏中心",
	"会员购",
	"漫画",
	"赛事",
	"动画",
	"音乐",
	"舞蹈",
	"知识",
	"科技",
	"生活",
	"美食",
	"鬼畜",
	"时尚",
	"资讯",
	"影视",
];
const search =
	'<form id="s" action="search"><input name="keyword" placeholder="黑神话 全新预告" autocomplete="off"><button type="submit"><svg width="16" height="16"></svg></button></form>';
// 站内搜索在新标签打开结果，与真实站点一致。
const searchScript = `document.getElementById("s").onsubmit=e=>{e.preventDefault();window.open("search?keyword="+encodeURIComponent(e.target.keyword.value),"_blank")};`;
const card = `const card=v=>'<div class="card"><a href="video/'+v.id+'?spm_id_from=333.337.search-card.all.click" target="_blank"><img width="160" height="90"></a><h3><a href="video/'+v.id+'?spm_id_from=333.337.search-card.all.click" target="_blank">'+v.title+'</a></h3><a href="space/'+v.up+'">'+v.up+'</a> <span>'+v.play+'</span> <span>'+v.date+'</span></div>';`;

/** 「搜视频，看评论区」：搜索开新页，点视频再开新页，评论滚到才加载且在 shadow root 里。 */
export function comments(): Scenario {
	const topics = ["入门", "配置", "扩展开发", "实战", "对比评测", "踩坑"];
	const videos = range(20).map((i) => ({
		id: `BV1${code()}`,
		title: `【pi agent】${pick(topics)}教程 第${i + 1}期`,
		up: `码农${String.fromCharCode(65 + i)}`,
		plays: randomInt(200, 90000),
		date: `2026-${10 + (i % 3)}-${10 + i}`,
	}));
	const top = videos[randomInt(6, 14)] as (typeof videos)[number];
	top.plays = 128000 + randomInt(1000);
	const answer = code();
	const people = range(14).map((i) => ({
		user: `用户${pick(["山", "海", "云", "星"])}${100 + i}`,
		text: pick([
			"讲得很清楚，三连了",
			"求出下一期",
			"第二步报错了，有人遇到吗",
			"终于有人讲这个了",
			"字幕好评",
		]),
		likes: randomInt(1, 300),
	}));
	const best = {
		user: `深夜写码_${randomInt(10, 99)}`,
		text: `跑通了，关键是把缓存阈值改成 ${answer}，默认值会反复重写`,
		likes: 2300 + randomInt(100),
	};
	people.splice(randomInt(5, 11), 0, best);
	const view = ({ plays, ...v }: (typeof videos)[number]) => ({
		...v,
		play: plays > 9999 ? `${(plays / 10000).toFixed(1)}万` : String(plays),
	});
	return {
		goal: "搜一下「pi agent 教程」，找播放量最高的那个视频，看看评论区点赞最多的评论是谁写的、说了什么。",
		must: [best.user, answer],
		events: [],
		respond({ path, query }) {
			if (path === "")
				return {
					html: shell({
						title: "哔站 - 首页",
						nav,
						search,
						script: `${searchScript}${card}get("api/feed").then(d=>app.innerHTML=d.map(card).join(""));`,
					}),
				};
			if (path === "api/feed")
				return {
					delay: 500,
					json: range(24).map((i) => ({
						id: `BV2${i}`,
						title: `${pick(["周末探店", "机箱装机", "钢琴翻弹", "历史杂谈"])} vol.${i}`,
						up: `UP主${i}`,
						play: `${randomInt(1, 90)}万`,
						date: "昨天",
					})),
				};
			if (path === "search")
				return {
					html: shell({
						title: `${query.get("keyword")}-哔站搜索`,
						nav,
						search,
						child: true,
						script: `${searchScript}${card}get("api/search?keyword="+encodeURIComponent(param("keyword"))).then(d=>app.innerHTML='<div role="tablist">'+["综合","视频","番剧","专栏","用户"].map(t=>'<button role="tab">'+t+'</button>').join("")+'</div>'+(d.map(card).join("")||"没有找到相关结果"));`,
					}),
				};
			if (path === "api/search")
				return {
					delay: 700,
					json: /pi/i.test(query.get("keyword") ?? "") ? videos.map(view) : [],
				};
			if (path.startsWith("video/")) {
				const video = videos.find((v) => path === `video/${v.id}`);
				if (!video) return { status: 404, html: "视频不见了" };
				return {
					html: shell({
						title: `${video.title}_哔站`,
						nav,
						child: true,
						aside: range(16)
							.map(
								(i) =>
									`<div><a href="v${i}"><img width="100" height="60"></a><a href="v${i}">相关推荐：Agent 工具横评 ${i}</a></div>`,
							)
							.join(""),
						script: `app.innerHTML='<h1>${video.title}</h1><div class="player" style="height:900px;background:#000"><button aria-label="播放"></button><button aria-label="弹幕"></button><button aria-label="全屏"></button></div><div class="toolbar"><button>点赞</button><button>投币</button><button>收藏</button><button>转发</button></div><p>本期讲怎么从零配置，代码在置顶评论。</p><div style="height:700px"></div><x-comments></x-comments>';
const thread=c=>{const el=document.createElement("x-thread");el.attachShadow({mode:"open"}).innerHTML='<div><a href="../space/'+c.user+'"><img width="40" height="40"></a><a href="../space/'+c.user+'">'+c.user+'</a><p>'+c.text+'</p><span>3天前</span> <button>赞 '+c.likes+'</button> <button>踩</button> <button>回复</button></div>';return el};
const box=app.querySelector("x-comments"),root=box.attachShadow({mode:"open"});root.innerHTML='<h2>评论</h2><div>加载中…</div>';
const timer=setInterval(async()=>{if(box.getBoundingClientRect().top>innerHeight+200)return;clearInterval(timer);const d=await get("../api/comments?id=${video.id}");root.innerHTML='<h2>评论 '+d.length+'</h2><button>最热</button><button>最新</button>';for(const c of d)root.append(thread(c))},200);`,
					}),
				};
			}
			if (path === "api/comments")
				return {
					delay: 600,
					json:
						query.get("id") === top.id
							? people
							: people.filter((p) => p !== best),
				};
		},
	};
}

/** 「找到我的关于 pi 的专栏」：入口藏在投稿页的子菜单里，目标在第二页。 */
export function column(): Scenario {
	const id = code();
	const title = `给 pi 写浏览器扩展：第 ${randomInt(2, 9)} 次重写`;
	const articles = range(27).map((i) => ({
		id: String(200000 + i),
		title: `${pick(["读书笔记", "旅行随记", "键盘折腾", "树莓派家庭影院"])} ${i + 1}`,
	}));
	articles.splice(randomInt(14, 21), 0, { id, title });
	const videos = range(20).map((i) => ({
		id: `BV3${i}`,
		title: i === 3 ? "树莓派 Pi 5 开箱" : `日常 vlog ${i}`,
	}));
	const tabs = ["主页", "动态", "投稿", "合集和系列", "收藏", "订阅", "设置"];
	const page = (script: string) => ({
		html: shell({
			title: "Charles 的个人空间",
			nav,
			search,
			script: `${searchScript}const head='<div class="h"><h1>Charles</h1><button>编辑资料</button></div><nav class="space-tabs">${tabs.map((t) => `<a href="${{ 主页: "./", 投稿: "videos" }[t] ?? "empty"}">${t}</a>`).join("")}</nav>';
const list=(items,to)=>'<ul>'+items.map(v=>'<li><a href="'+to+v.id+'?from=space"><img width="120" height="70"></a><h3><a href="'+to+v.id+'?from=space">'+v.title+'</a></h3><span>'+(v.id.length*37)+' 阅读</span></li>').join("")+'</ul>';
const side='<div class="side"><a href="videos">视频 20</a><a href="empty">图文 3</a><a href="articles">专栏 28</a><a href="empty">音频 0</a></div>';
${script}`,
		}),
	});
	return {
		goal: "这是我的个人空间，找到我写的关于 pi 的那篇专栏，把标题和链接给我。",
		must: [title, `read/cv${id}`],
		events: [],
		respond({ path, query }) {
			switch (path) {
				case "":
					return page(
						`get("api/videos").then(d=>app.innerHTML=head+'<h2>代表作</h2>'+list(d.slice(0,8),"video/"));`,
					);
				case "videos":
					return page(
						`get("api/videos").then(d=>app.innerHTML=head+side+list(d,"video/"));`,
					);
				case "articles":
					return page(
						`const load=async p=>{const d=await get("api/articles?page="+p);app.innerHTML=head+side+list(d.items,"read/cv")+'<div class="pager">'+Array.from({length:d.pages},(_,i)=>'<button '+(i+1===d.page?'disabled':'')+' onclick="load('+(i+1)+')">'+(i+1)+'</button>').join("")+(d.page<d.pages?'<button onclick="load('+(d.page+1)+')">下一页</button>':'')+' 共 '+d.pages+' 页</div>'};load(1);`,
					);
				case "empty":
					return page('app.innerHTML=head+"<p>这里什么也没有</p>";');
				case "api/videos":
					return { json: videos, delay: 600 };
				case "api/articles":
					return {
						json: paged(articles, Number(query.get("page")), 12),
						delay: 600,
					};
			}
			if (path === `read/cv${id}`)
				return page(`app.innerHTML="<h1>${title}</h1><p>正文</p>";`);
		},
	};
}
