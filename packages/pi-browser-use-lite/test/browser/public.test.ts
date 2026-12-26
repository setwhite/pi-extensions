import { expect, it } from "vitest";
import { buildConfig } from "../../src/config/validate.ts";
import { denial } from "../e2e/policy.ts";
import { missing, type PublicTask, videoTask } from "../e2e/public.ts";

const url = "https://nodejs.org/en/download/archive/v24";
const older = "https://nodejs.org/en/download/archive/v22";
const task: PublicTask = {
	url,
	goal: "",
	links: [],
	pages: [
		{ url, major: "24", facts: ["11.21.3", "13.6.233.17"] },
		{ url: older, major: "22", facts: ["10.9.9", "12.4.254.21"] },
	],
};

it("拒绝把跳往番剧的热门条目当作普通投稿", () => {
	const post = {
		bvid: "BV1RiSMzWE3a",
		title: "红线",
		owner: { name: "爱神北海" },
		desc: "本视频的剧本，内容划分，图片生成，视频生成，提示词编写",
	};
	const series = {
		...post,
		bvid: "BV1SDSGz8Emo",
		redirect_url: "https://www.bilibili.com/bangumi/play/ep3854830",
	};
	expect(() => videoTask([series])).toThrow();
	expect(videoTask([series, post]).url).toBe(
		"https://www.bilibili.com/video/BV1RiSMzWE3a/",
	);
});

it("知道答案不代表看过网页，两个版本的证据和答案不可串行", () => {
	const current = "24 | 11.21.3 | 13.6.233.17";
	const prior = "22 | 10.9.9 | 12.4.254.21";
	const answer = [current, prior].join("\n");
	const evidence = [
		{ url, text: current },
		{ url: older, text: prior },
	];
	expect(missing(task, answer, evidence)).toEqual([]);
	expect(missing(task, answer, [])).not.toEqual([]);
	expect(missing(task, answer, [{ url, text: answer }])).not.toEqual([]);
	expect(missing(task, answer.replace("24 |", "22 |"), evidence)).not.toEqual(
		[],
	);
	expect(
		missing(task, answer.replace("10.9.9", "10.9.99"), evidence),
	).not.toEqual([]);
});

it("真实站点限制整批操作，不允许跨站、任意脚本、写入或以 API 代替浏览", () => {
	const { tools } = buildConfig({}, ".", []);
	const check = (...steps: unknown[][]) =>
		denial("browser", { steps }, task, tools);
	expect(check(["open", url], ["wait", 1000], ["text", "npm"])).toBeUndefined();
	for (const bad of [
		["open", `${url}?q=x`],
		["go", "https://nodejs.org/dist/index.json"],
		["go", "https://nodejs.org@example.org/en/download/archive/v24"],
		["wait", "js:document.title"],
		["eval", "location.href"],
		["network"],
		["cdp", "Page.enable"],
		["click", "@1"],
		["type", "Search", "q", "Enter"],
		["key", "Enter"],
		["shot", "full"],
	]) {
		expect(check(bad)).toBeDefined();
		expect(check(["read"], bad)).toBeDefined();
	}
	expect(check(["open", url], ["go", older])).toBeDefined();
});
