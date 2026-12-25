import { randomInt } from "node:crypto";
import { code, pick, range, type Scenario, shell } from "./shell.ts";

/** 「最近一封带优惠码的邮件」：虚拟列表，阅读窗格异步加载，标签和值不在同一行。 */
export function mail(): Scenario {
	const coupon = `VIP-${code()}`;
	const old = `OLD-${code()}`;
	const day = randomInt(11, 29);
	const mails = range(48).map((i) => ({
		id: String(i),
		from: pick(["GitHub", "招商银行", "知乎", "Notion", "京东", "HR 小组"]),
		subject: pick([
			"[repo] CI 运行成功",
			"信用卡电子账单",
			"本周精选",
			"会议纪要",
			"你的包裹已签收",
		]),
		body: "<p>这是一封普通通知邮件，无需回复。</p>",
	}));
	const offer = (value: string, until: string) =>
		`<p>亲爱的会员：</p><p>感谢一路相伴，下面是本次福利，下单时在结算页填写即可。</p><div>优惠码</div><div>${value}</div><div>有效期至</div><div>${until}</div><p>满 200 元可用，不与其他活动叠加。</p><a href="u">退订</a>`;
	mails[randomInt(7, 11)] = {
		id: "new",
		from: "云杉商城",
		subject: "会员日福利：优惠码已到账",
		body: offer(coupon, `2027 年 1 月 ${day} 日`),
	};
	mails[randomInt(19, 26)] = {
		id: "old",
		from: "云杉商城",
		subject: "双十一优惠码提醒",
		body: offer(old, "2026 年 11 月 12 日"),
	};
	const tools = [
		"新邮件",
		"删除",
		"存档",
		"举报",
		"清扫",
		"移动到",
		"答复",
		"全部答复",
		"转发",
		"已读/未读",
		"类别",
		"标记",
		"固定",
		"暂停",
		"撤消",
		"打印",
	];
	return {
		goal: "帮我在邮箱里找最近一封带优惠码的邮件，告诉我优惠码和到期日。",
		must: [coupon, new RegExp(`1\\s*[月/.-]\\s*${day}`)],
		mustNot: [old],
		events: [],
		respond({ path, query }) {
			if (path === "")
				return {
					html: shell({
						title: "邮件 - Charles - Outlook",
						nav: ["邮件", "日历", "联系人", "文件", "待办", "应用"],
						search:
							'<input aria-label="搜索" placeholder="搜索" onkeydown="if(event.key===\'Enter\')find(this.value)">',
						script: `app.innerHTML='<div role="toolbar">${tools.map((t) => `<button>${t}</button>`).join("")}</div><div style="display:flex"><div role="tree">${["收件箱 48", "垃圾邮件", "草稿", "已发送邮件", "已删除邮件", "存档"].map((t) => `<div role="treeitem" tabindex="0">${t}</div>`).join("")}</div><div id="list" role="listbox" aria-label="邮件列表" style="height:420px;width:360px;overflow:auto"></div><div id="pane" role="main" tabindex="0" style="flex:1"><p>选择要阅读的邮件</p></div></div>';
const list=document.getElementById("list"),pane=document.getElementById("pane");let rows=[],shown=0;
const more=()=>{for(const m of rows.slice(shown,shown+14)){const el=document.createElement("div");el.setAttribute("role","option");el.tabIndex=0;el.setAttribute("aria-label",m.from+" "+m.subject+" "+m.time);el.style.height="60px";el.innerHTML='<b>'+m.from+'</b> <span>'+m.subject+'</span> <small>'+m.time+'</small>';el.onclick=async()=>{pane.innerHTML="<p>正在加载…</p>";const d=await get("api/mail?id="+m.id);pane.innerHTML="<h2>"+m.subject+"</h2><button>答复</button><button>转发</button>"+d.body};list.append(el)}shown+=14};
const find=async q=>{const d=await get("api/mails?q="+encodeURIComponent(q));rows=d;shown=0;list.innerHTML=d.length?"":"未找到任何内容";more()};
setInterval(()=>{if(shown<rows.length&&list.scrollTop+list.clientHeight>list.scrollHeight-80)more()},150);find("");`,
					}),
				};
			if (path === "api/mails") {
				const q = query.get("q") ?? "";
				return {
					delay: 600,
					json: mails
						.map(({ body, ...m }, i) => ({
							...m,
							time: i < 6 ? `${10 - i}:2${i}` : `12/${26 - Math.floor(i / 2)}`,
							hit:
								m.from.includes(q) || m.subject.includes(q) || body.includes(q),
						}))
						.filter((m) => m.hit),
				};
			}
			if (path === "api/mail")
				return {
					delay: 500,
					json: { body: mails.find((m) => m.id === query.get("id"))?.body },
				};
		},
	};
}

/** 「讨论最多的帖子，楼主最后用了什么」：结论在折叠的回复里，由楼主本人给出。 */
export function forum(): Scenario {
	const choice = `${pick(["Lantern", "Harbor", "Quartz"])}-${randomInt(100, 999)}`;
	const nav = [
		"Home",
		"Popular",
		"Explore",
		"All",
		"r/LocalLLaMA",
		"r/ChatGPTCoding",
		"r/programming",
		"r/webdev",
		"r/chrome_extensions",
		"r/selfhosted",
	];
	const posts = range(18).map((i) => ({
		id: `t${code()}`,
		title: pick([
			"Reducing token usage in browser agents",
			"Browser extension keeps eating my context",
			"Token usage comparison: DOM vs a11y tree",
			"Is my extension leaking tokens?",
		]).concat(` (${i + 1})`),
		comments: randomInt(2, 90),
	}));
	const hot = posts[randomInt(5, 12)] as (typeof posts)[number];
	hot.comments = 412;
	const talk = range(34).map((i) => ({
		user: i === 9 ? "op_marlow" : `dev_${i}`,
		op: i === 9,
		text:
			i === 9
				? "Thanks all, still testing. Leaning towards Beacon-1 but not sure yet."
				: pick([
						"I switched to Beacon-1 and it was fine, though the long pages were still a problem for me after a few days of use.",
						"Have you tried trimming the navigation links? They were most of the output in my case.",
						"Same problem here. Following this thread.",
						"We measured this at work: the accessibility tree was smaller but missed the shadow DOM content entirely.",
					]),
		score: randomInt(1, 200),
	}));
	const late = range(12).map((i) => ({
		user: i === 7 ? "op_marlow" : `late_${i}`,
		op: i === 7,
		text:
			i === 7
				? `Update after two weeks: went with ${choice} in the end, Beacon-1 dropped too many controls.`
				: "Great write-up, thanks for sharing the numbers.",
		score: randomInt(1, 60),
	}));
	return {
		goal: "搜一下 browser extension token usage，找到讨论最多的那个帖子，看看楼主最后用的是哪个方案。",
		must: [choice],
		events: [],
		respond({ path, query }) {
			const search =
				'<form action="search"><input name="q" type="search" placeholder="Search Reddit"></form>';
			if (path === "" || path === "search")
				return {
					html: shell({
						title: path
							? "Search results"
							: "Reddit - The heart of the internet",
						nav,
						search,
						aside: range(10)
							.map(
								(i) =>
									`<a href="r/pop${i}">r/popular_community_${i}</a><p>${i + 2}M members</p>`,
							)
							.join(""),
						script: `get("api/posts?q="+encodeURIComponent(param("q"))).then(d=>app.innerHTML=d.map(p=>'<article aria-label="'+p.title+'"><a href="thread?id='+p.id+'" aria-label="'+p.title+'"></a><h2><a href="thread?id='+p.id+'">'+p.title+'</a></h2><span>'+p.comments+' comments</span><button>Upvote</button><button>Downvote</button><button>Share</button></article>').join("")||"<p>No results</p>");`,
					}),
				};
			if (path === "api/posts")
				return {
					delay: 600,
					json: query.get("q")
						? posts
						: range(10).map((i) => ({
								id: `n${i}`,
								title: `Daily news thread ${i}`,
								comments: i * 7,
							})),
				};
			if (path === "thread") {
				const post = posts.find((p) => p.id === query.get("id"));
				if (!post) return { status: 404, html: "Page not found" };
				return {
					html: shell({
						title: `${post.title} : r/LocalLLaMA`,
						nav,
						search,
						script: `app.innerHTML='<main><h1>${post.title}</h1><a href="user/op_marlow">op_marlow</a><p>My agent burns 200k tokens on simple lookups. Which snapshot approach should I use? I will report back.</p><div id="c"></div></main>';
const box=document.getElementById("c"),add=d=>{for(const c of d){const el=document.createElement("div");el.setAttribute("role","article");el.innerHTML='<a href="user/'+c.user+'">'+c.user+'</a> '+(c.op?'<span>OP</span>':'')+' <span>2 days ago</span><p>'+c.text+'</p><button>Upvote</button><span>'+c.score+'</span><button>Downvote</button><button>Reply</button><button>Share</button>';box.append(el)}};
get("api/thread?id=${post.id}").then(d=>{add(d);const b=document.createElement("button");b.textContent="View more comments";b.onclick=async()=>{b.remove();add(await get("api/more?id=${post.id}"))};box.after(b)});`,
					}),
				};
			}
			if (path === "api/thread") return { delay: 700, json: talk };
			if (path === "api/more")
				return {
					delay: 500,
					json:
						query.get("id") === hot.id ? late : late.filter((item) => !item.op),
				};
		},
	};
}

/** 「他写的那篇文章里测得多少」：整页容器可聚焦，长文，读到一半弹登录框。 */
export function article(): Scenario {
	const minutes = randomInt(6, 58);
	const price = `${randomInt(3, 9)}.${randomInt(11, 99)}`;
	const id = code();
	const filler = (i: number) =>
		`<p>第 ${i} 组实验记录了请求前缀、工具定义和历史消息的变化。结果表明，只要前缀里有一个字节不同，后面的内容就要重新计算。这一组没有观察到别的因素影响结论，原始数据放在文末附录。</p>`;
	const body = [
		"<h2>背景</h2>",
		...range(12).map(filler),
		"<h2>实测结果</h2>",
		`<p>我们每隔一分钟重放同一个请求，连续测了三天。缓存在空闲 ${minutes} 分钟后失效，期间每次命中都会重新计时。</p>`,
		`<p>写入的单价是每百万 token ${price} 美元，读取只有它的十分之一。</p>`,
		"<h2>讨论</h2>",
		...range(14).map((i) => filler(i + 20)),
	].join("");
	const titles = range(14).map((i) => ({
		id: String(500 + i),
		title: pick([
			"上下文窗口真的越大越好吗",
			"谈谈工具描述的写法",
			"一次线上事故复盘",
		]),
	}));
	titles.splice(randomInt(5, 11), 0, { id, title: "提示词缓存到底能活多久" });
	const nav = ["首页", "知乎直答", "知乎知学堂", "等你来答", "热榜", "关注"];
	const frame = (title: string, script: string) => ({
		html: shell({
			title,
			nav,
			search: '<input aria-label="搜索" value=""><button>提问</button>',
			aside:
				'<div>个人成就</div><p>获得 3.2 万次赞同</p><a href="x">关注了 82</a><a href="x">关注者 9,120</a>',
			script,
		}),
	});
	return {
		goal: "这是一个答主的主页，找到他写的那篇讲提示词缓存的文章，告诉我他实测缓存空闲多久失效、写入每百万 token 多少钱。",
		must: [new RegExp(`${minutes}\\s*分`), price],
		events: [],
		respond({ path, query }) {
			if (path === "" || path === "posts")
				return frame(
					"夜航 - 知乎",
					`app.innerHTML='<div role="main" tabindex="0"><h1>夜航</h1><button>关注</button><button>发私信</button><ul class="tabs"><li><a href="./">动态</a></li><li><a href="./">回答 132</a></li><li><a href="posts">文章 15</a></li><li><a href="./">想法 40</a></li></ul><div id="list" role="list"></div></div>';
get("api/${path || "home"}").then(d=>document.getElementById("list").innerHTML=d.map(a=>'<div role="listitem" tabindex="0"><h2><a href="p?id='+a.id+'">'+a.title+'</a></h2><p>'+a.text+'</p><button>赞同 128</button><button>16 条评论</button><button>分享</button><button>收藏</button></div>').join(""));`,
				);
			if (path === "api/home" || path === "api/posts")
				return {
					delay: 700,
					json: (path === "api/posts"
						? titles
						: range(8).map((i) => ({
								id: `q${i}`,
								title: `如何看待近期的第 ${i} 个热点？`,
							}))
					).map((item) => ({
						...item,
						text: "这个问题要分几层看。先说结论，再说我是怎么得出来的，中间会引用一些公开资料……阅读全文",
					})),
				};
			if (path === "p")
				return frame(
					"文章 - 知乎",
					`get("api/post?id="+param("id")).then(d=>{app.innerHTML='<div role="main" tabindex="0"><h1>'+d.title+'</h1><a href="./">夜航</a><button>关注</button><article>'+d.body+'</article><button>赞同 128</button><button>收藏</button></div>'});
setTimeout(()=>{const m=document.createElement("div");m.className="mask";m.innerHTML='<div class="box" role="dialog" aria-modal="true"><h2>登录知乎，您可以享受以下权益</h2><p>更懂你的优质内容</p><input placeholder="手机号"><input placeholder="输入 6 位短信验证码"><button>登录/注册</button><button aria-label="关闭">×</button></div>';m.querySelector("[aria-label]").onclick=()=>m.remove();document.body.append(m)},900);`,
				);
			if (path === "api/post") {
				const post = titles.find((item) => item.id === query.get("id"));
				return {
					delay: 400,
					json: {
						title: post?.title ?? "内容不存在",
						body: post?.id === id ? body : "<p>略。</p>",
					},
				};
			}
		},
	};
}
