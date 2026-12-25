import { writeFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import * as sdk from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { withLivePi } from "../../../../scripts/live-pi.mjs";
import { createWiring } from "../../src/index.ts";
import { temporaryDir } from "../temporary-dir.ts";

it("crosses a 64K watermark, then recalls a fuzzy incident from archived pages", async () => {
	const dir = await temporaryDir();
	const configPath = join(dir, "config.json");
	const pages = join(dir, "archive");
	await writeFile(
		configPath,
		JSON.stringify({
			watermark: { tokens: 65_536 },
			hotZone: { tokens: 8_192 },
			pages: { dir: pages },
			index: { memoryTokens: 256 },
		}),
	);
	const services = [
		"订单中心",
		"库存同步",
		"会员积分",
		"搜索索引",
		"支付回调",
		"发票服务",
		"物流轨迹",
		"优惠券",
		"商品目录",
		"风控规则",
		"消息推送",
		"售后工单",
	];
	const teams = [
		"基础架构组",
		"交易平台组",
		"应用运维组",
		"中间件组",
		"数据服务组",
	];
	const symptoms = [
		"接口延迟突然升高",
		"队列积压持续增长",
		"缓存命中率明显下降",
		"定时任务重复执行",
		"部分请求返回超时",
		"磁盘使用率快速上涨",
		"消息消费出现滞后",
		"鉴权服务偶发拒绝",
		"分页结果出现重复",
		"上游回调大量丢失",
		"索引重建速度变慢",
		"监控采集出现断点",
	];
	const causes = [
		"下游限流阈值配置过低",
		"旧版本客户端没有退避",
		"索引分片分布不均",
		"灰度实例时钟不同步",
		"重试策略放大了瞬时流量",
		"缓存键遗漏租户前缀",
		"定时任务缺少幂等保护",
		"慢查询占满了工作线程",
		"配置中心推送顺序错乱",
		"日志采样规则匹配过宽",
		"连接回收时间设置过长",
		"磁盘写满导致日志丢弃",
	];
	const actions = [
		"临时调大限流并回滚配置",
		"先摘除异常实例再分批重启",
		"手工重建缓存并补充校验",
		"暂停调度后补做幂等清理",
		"切到备用集群并保留现场",
		"降低采样比例并清理旧日志",
		"回退版本并重新发布灰度",
		"扩充工作线程并记录慢查询",
		"修正分片路由后逐步均衡",
		"关闭问题规则并补发告警",
		"隔离故障节点后恢复流量",
		"清空积压队列后按租户重放",
	];
	const followUps = [
		"补充了监控告警和值班手册",
		"安排下周复盘并补回归用例",
		"把配置检查加入发布流水线",
		"新增容量看板并设阈值",
		"清理历史脚本并更新文档",
		"排期替换旧版本依赖",
		"增加了幂等键与重试上限",
		"把故障节点加入自动摘除",
		"补充分片演练和降级开关",
		"将该场景纳入月度巡检",
	];
	const handoffs = [
		"值班同学同步在群里更新进展并在交接时标注影响范围",
		"当班记录写明了回滚版本和恢复顺序供下一班核对",
		"监控截图与关键日志已归档并在早会上做了说明",
		"相关租户已逐一回访并在工单里补充处理结论",
	];
	const record = (i: number): string => {
		const pick = (items: readonly string[], salt: number): string => {
			const item = items[(i * 13 + salt * 7 + i * i) % items.length];
			if (item === undefined) throw new Error("empty fixture list");
			return item;
		};
		const day = new Date(Date.UTC(2026, 0, 1));
		day.setUTCDate(day.getUTCDate() + (i % 150));
		const date = day.toISOString().slice(0, 10);
		const hour = String(1 + ((i * 7) % 24)).padStart(2, "0");
		const minute = String((i * 17) % 60).padStart(2, "0");
		return `【值班记录 ${String(i + 1).padStart(3, "0")}】${date} ${hour}:${minute}，${pick(teams, i)}处理${pick(services, i + 1)}时发现${pick(symptoms, i + 2)}。排查确认${pick(causes, i + 3)}，随后${pick(actions, i + 4)}。后续由${pick(teams, i + 5)}跟进，${pick(followUps, i + 6)}。${pick(handoffs, i + 7)}。`;
	};
	const incidents = [
		{
			at: 113,
			report:
				"【事故复盘 2026-04-18】财务月结当晚，订单导出任务连续失败，接口一直返回对象存储 503，并不是数据库 SQL 报错。排查发现导出服务会把全年账单一次性读进内存，容器在内存耗尽前反复重试，又把数据库连接池占满。临时处理是按账期分批导出，并给对象存储写入加上退避重试；当班先恢复月结报表，后续由数据平台组在两周内改成流式分片上传并补上容量告警。",
			fingerprints: [
				"全年账单",
				"full-year",
				"full year",
				"对象存储",
				"object-storage",
				"object storage",
				"连接池",
				"connection pool",
				"数据平台组",
				"data platform",
				"月结",
				"month-end",
			],
			query:
				"之前那批运维记录里，有一次财务月结当晚的订单导出连续失败。那次故障的真正根因是什么，临时怎么处理，哪个团队继续跟进？请结合记录简要回答。",
			retrieval: /月结|订单导出|对象存储|内存/,
			checks: [
				/全年账单|一次性|内存|OOM|full[- ]?year/i,
				/分批|按账期|退避|重试|分片/i,
				/数据平台/,
			],
		},
		{
			at: 196,
			report:
				"【事故复盘 2026-05-09】大促开售两分钟后，库存同步服务给前台展示的可用量偏高，部分订单出现超卖。排查确认缓存里保存的是扣减前的库存快照，异步回写又按旧版本覆盖了新余额。临时处理是先暂停该仓位的自动同步，按支付成功订单人工校准库存，再给回写接口补充版本号校验；后续由库存平台组改为按仓分批刷新并增加对账任务。",
			fingerprints: [
				"超卖",
				"oversell",
				"库存快照",
				"stock snapshot",
				"旧版本覆盖",
				"overwrote",
				"库存平台组",
				"inventory platform",
			],
			query:
				"之前那批运维记录里，大促刚开售时出现过一次库存显示偏高和超卖，原因是什么，临时怎么止损，哪个团队后续改造？",
			retrieval: /库存|超卖|大促/,
			checks: [
				/缓存|快照|旧版本|覆盖/i,
				/暂停|同步|人工校准|版本号|按仓|分批|对账/,
				/库存平台/,
			],
		},
		{
			at: 274,
			report:
				"【事故复盘 2026-06-02】支付回调重试期间，同一笔订单生成了两张发票，客户看到重复扣款提醒。排查确认支付网关没有传幂等键，发票服务把每次重试都当成新回调，而且数据库唯一索引只约束了订单号加金额。临时关闭自动开票开关，人工作废重复发票并通知客服；后续由支付团队在回调里加入事件 ID，把幂等记录写入同一事务，并补发对账日报。",
			fingerprints: [
				"重复发票",
				"duplicate invoice",
				"幂等键",
				"idempotency",
				"事件 ID",
				"event ID",
				"支付团队",
				"payment team",
			],
			query:
				"之前运维记录里提到过一次支付重试导致重复开票的事故，真正原因是什么，当时怎么处理，哪个团队负责修复？",
			retrieval: /支付|发票|幂等/,
			checks: [
				/幂等|事件\s*ID|重复回调|重试|唯一索引/i,
				/关闭|自动开票|作废|人工|幂等记录|对账/,
				/支付团队/,
			],
		},
		{
			at: 351,
			report:
				"【事故复盘 2026-07-14】商品改名后搜索页仍显示旧标题，持续了将近半天。排查确认重建索引的消费者卡在一个异常分区上，后面的更新消息都没被处理，监控只看总消费量所以没有报警。临时把消费者位点重置到故障前并限制并发重放，同时在搜索接口按商品更新时间过滤陈旧文档；后续由搜索组改成按分区对账并给每个分区补延迟告警。",
			fingerprints: [
				"旧标题",
				"stale title",
				"异常分区",
				"stuck partition",
				"搜索组",
				"search team",
				"位点重置",
				"consumer offset",
			],
			query:
				"之前记录里有一次商品改名后搜索页长时间显示旧标题，故障根因和临时处置是什么，哪个团队跟进？",
			retrieval: /搜索|索引|旧标题|分区/,
			checks: [
				/分区|位点|消费|卡住|异常/,
				/重置|重放|并发|过滤|陈旧|对账/,
				/搜索组/,
			],
		},
		{
			at: 427,
			report:
				"【事故复盘 2026-08-08】优惠券领用接口在整点活动开始后大量请求数据库，缓存命中率反而掉到很低。排查确认不存在的券码也会查库并回写空值，攻击脚本用随机券码绕过了限购校验，缓存里还遗漏了活动维度的前缀。临时在入口加验签和速率限制，对不存在的券码缓存短时空结果，并清理被污染的热键；后续由营销平台组把券码校验前移并补充异常领用告警。",
			fingerprints: [
				"缓存穿透",
				"cache penetration",
				"随机券码",
				"random coupon",
				"营销平台组",
				"速率限制",
				"rate limit",
				"空结果",
			],
			query:
				"之前记录里有一次整点优惠券活动开始时数据库压力突然升高，发生了什么，临时怎么处理，哪个团队后续修复？",
			retrieval: /优惠券|券码|缓存/,
			checks: [
				/不存在|空值|缓存穿透|随机|绕过/,
				/验签|速率限制|限流|空结果|清理|热键/,
				/营销平台/,
			],
		},
		{
			at: 503,
			report:
				"【事故复盘 2026-09-03】物流轨迹页面部分包裹始终停在已揽收，实际早已签收。排查确认轨迹回调被写进了延迟队列，但重试耗尽后直接进入死信目录，没有任何告警；同时面单号和运单号的映射在两个区域不一致。临时消费死信并重新映射问题运单，对当日受影响客户发送说明；后续由物流平台组改为按面单号统一路由并给死信队列增加积压告警。",
			fingerprints: [
				"已揽收",
				"死信目录",
				"dead letter",
				"物流平台组",
				"logistics team",
				"面单号",
				"waybill",
				"延迟队列",
			],
			query:
				"之前记录里有一次部分包裹的物流轨迹停在已揽收但实际已签收，原因是什么，临时怎么补救，哪个团队跟进？",
			retrieval: /物流|包裹|轨迹|死信/,
			checks: [
				/死信|重试|延迟队列|映射|区域|不一致/,
				/消费死信|重新映射|重放|通知|说明/,
				/物流平台/,
			],
		},
		{
			at: 578,
			report:
				"【事故复盘 2026-10-11】凌晨一条活动通知被重复推送给同一批用户，部分用户收到了十几条。排查确认通知任务按分片重跑时没有检查发送记录，缓存里的去重键又设置了很短过期时间，旧版本实例还在同时运行。临时关闭推送开关，按幂等键清理重复任务并给受影响用户发送合并说明；后续由消息组把发送记录落库，并使用任务批次号做全局去重。",
			fingerprints: [
				"重复推送",
				"duplicate push",
				"去重键",
				"dedup",
				"消息组",
				"messaging team",
				"活动通知",
				"发送记录",
			],
			query:
				"之前运维记录里有一次凌晨活动通知重复推送给用户的事故，根因是什么，当时怎么处理，哪个团队负责后续改造？",
			retrieval: /通知|推送|重复|消息/,
			checks: [
				/分片|重跑|去重键|过期|旧版本|发送记录/,
				/关闭|推送|清理|幂等|合并|说明/,
				/消息组/,
			],
		},
		{
			at: 649,
			report:
				"【事故复盘 2026-11-06】每日对账报表生成时间从十分钟拖到两个多小时，财务早班无法按时核对。排查确认报表 SQL 在时间范围字段上做了函数转换导致索引失效，同时导出服务把明细一次性放在内存里排序。临时改为按天拆分任务并走覆盖索引，先恢复当日核对；后续由数据平台组把报表改成流式聚合并限制单次扫描分区数。",
			fingerprints: [
				"对账报表",
				"reconciliation report",
				"索引失效",
				"index invalidation",
				"覆盖索引",
				"covering index",
				"流式聚合",
				"streaming aggregation",
			],
			query:
				"之前记录里有一次每日对账报表生成特别慢影响早班核对，根因和临时办法是什么，哪个团队继续改？",
			retrieval: /报表|对账|索引|任务/,
			checks: [
				/索引|函数|覆盖索引|内存|排序/i,
				/按天|拆分|流式|限制|分区|覆盖索引/,
				/数据平台/,
			],
		},
		{
			at: 721,
			report:
				"【事故复盘 2026-12-01】会员积分迁移完成后，部分老用户余额少了，积分兑换接口报余额不足。排查确认迁移脚本按当前等级重算过期积分，把历史冻结记录当成有效余额；任务重跑时又用新批次覆盖了当天的变更日志。临时暂停积分消费，按流水重放冻结记录恢复余额，并保留问题批次形成工单；后续由会员组改为按流水追加迁移并双写核对。",
			fingerprints: [
				"积分迁移",
				"points migration",
				"冻结记录",
				"frozen records",
				"会员组",
				"membership team",
				"变更日志",
				"余额不足",
			],
			query:
				"之前记录里有一次会员积分迁移后部分老用户余额变少，为什么会这样，临时怎么恢复，哪个团队后续处理？",
			retrieval: /积分|会员|迁移|余额/,
			checks: [
				/迁移|冻结|重算|覆盖|历史/,
				/暂停|重放|流水|恢复|工单/,
				/会员组/,
			],
		},
		{
			at: 803,
			report:
				"【事故复盘 2027-01-12】风控规则上线后，一批正常下单被误拦截，客服收到大量投诉。排查确认新规则把凌晨时段的正常退款也计入了异常频次，灰度只观察了通过率没有抽样命中原因；配置里阈值单位还从小数改成了百分比。临时回滚规则版本并给白名单用户放行，人工复核被拒订单；后续由风控平台组增加影子模式评估并修正单位和时间窗口。",
			fingerprints: [
				"误拦截",
				"false positive",
				"影子模式",
				"shadow mode",
				"风控平台组",
				"risk platform",
				"阈值单位",
				"异常频次",
			],
			query:
				"之前运维记录里有一次新上线的风控规则误拦截正常下单，问题出在哪，临时怎么处理，哪个团队继续改进？",
			retrieval: /风控|规则|拦截|订单/,
			checks: [
				/退款|频次|阈值|单位|百分比|凌晨|灰度/,
				/回滚|白名单|放行|复核/,
				/风控平台/,
			],
		},
	];
	const byIndex = new Map(
		incidents.map((incident) => [incident.at, incident.report]),
	);
	const corpus = Array.from(
		{ length: 900 },
		(_, i) => byIndex.get(i) ?? record(i),
	).join("\n\n");
	expect(corpus.length).toBeGreaterThan(100_000);
	const allowedTools = new Set(["read", "grep", "ls"]);
	const restrictReads: sdk.ExtensionFactory = (pi) => {
		pi.on("tool_call", (event) => {
			if (!allowedTools.has(event.toolName))
				return { block: true, reason: "Only archive inspection allowed" };
			const raw = (event.input as { path?: unknown }).path;
			if (typeof raw !== "string" || raw === "")
				return { block: true, reason: "Archive path required" };
			const path = relative(pages, raw);
			if (isAbsolute(path) || path.startsWith(".."))
				return { block: true, reason: "Only archive inspection allowed" };
		});
	};
	await withLivePi(
		sdk,
		{
			extensions: [createWiring({ configPath }), restrictReads],
			tools: ["read", "grep", "ls"],
		},
		async (session) => {
			await session.bindExtensions({});
			await session.prompt(
				`下面是我整理的一批运维值班记录，之后我会追问其中一次事故。现在不要调用工具，只回复 Received，不要总结。\n\n${corpus}`,
			);
			await session.prompt(
				"先停在这里，等我稍后提问那次事故。只回复 Waiting。",
			);
			const entry = session.sessionManager
				.getBranch()
				.findLast((item) => item.type === "compaction");
			if (entry?.type !== "compaction")
				throw new Error("No automatic compaction");
			expect(entry.details).toMatchObject({ kind: "pi-demand-compact" });
			expect(entry.usage?.output).toBeGreaterThan(0);
			expect(entry.summary).toContain("## Working state");
			const context = JSON.stringify(session.messages);
			const retained = JSON.stringify(
				session.messages.filter((m) => m.role === "user"),
			);
			expect(retained).toContain("先停在这里，等我稍后提问那次事故。");
			expect(retained).not.toContain("下面是我整理的一批运维值班记录");
			expect(entry.summary.length).toBeLessThan(corpus.length);
			const incident = incidents.find((item) =>
				item.fingerprints.every((term) => !context.includes(term)),
			);
			if (!incident) throw new Error("All incident details present in handoff");
			const retrievals: string[] = [];
			session.subscribe((event) => {
				if (
					event.type === "tool_execution_end" &&
					allowedTools.has(event.toolName) &&
					!event.isError
				)
					retrievals.push(JSON.stringify(event.result.content));
			});
			await session.prompt(incident.query);
			const answer = session.getLastAssistantText() ?? "";
			expect(retrievals.join("")).toMatch(incident.retrieval);
			for (const check of incident.checks) expect(answer).toMatch(check);
		},
	);
});
