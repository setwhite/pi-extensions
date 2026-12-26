import assert from "node:assert/strict";

export interface PublicTask {
	url: string;
	goal: string;
	// Only the judge gets this snapshot, never the model.
	pages: { url: string; facts: string[]; major?: string }[];
	links: string[];
	fragments?: string[];
}

async function snapshot<T>(url: string): Promise<T> {
	const response = await fetch(url, {
		redirect: "error",
		signal: AbortSignal.timeout(15000),
	});
	assert(response.ok, `Reference unavailable: ${url} (${response.status})`);
	return (await response.json()) as T;
}

interface Video {
	bvid: string;
	title: string;
	desc: string;
	owner: { name: string };
	redirect_url?: string;
}
async function bili(): Promise<PublicTask> {
	const feed: { code: number; data: { list: Video[] } } = await snapshot(
		"https://api.bilibili.com/x/web-interface/popular?ps=10&pn=1",
	);
	assert.equal(feed.code, 0, "Bilibili popular feed unavailable");
	return videoTask(feed.data.list);
}

export function videoTask(list: Video[]): PublicTask {
	// Series and films redirect to bangumi, not the uploader's video page.
	const video = list.find(
		(v) =>
			!v.redirect_url &&
			/^BV[a-zA-Z0-9]{10}$/.test(v.bvid) &&
			v.title &&
			v.owner?.name &&
			/^[\p{L}\p{N}\p{P} ]{20}/u.test(v.desc) &&
			!v.desc.startsWith(v.title),
	);
	assert(video, "No public video with a quotable description");
	const url = `https://www.bilibili.com/video/${video.bvid}/`;
	return {
		url,
		goal: "朋友只发了这个 B 站链接，我没法开声音。帮我看看是谁发的、完整标题是什么，再摘一下简介开头的原文（至少 20 个字），别把推荐视频当成正片。",
		pages: [
			{
				url,
				facts: [
					video.title,
					video.owner.name,
					Array.from(video.desc).slice(0, 20).join(""),
				],
			},
		],
		links: [],
	};
}

async function node(): Promise<PublicTask> {
	const releases: { version: string; npm: string; v8: string }[] =
		await snapshot("https://nodejs.org/dist/index.json");
	const pages = ["24", "22"].map((major) => {
		const release = releases.find((r) => r.version.startsWith(`v${major}.`));
		assert(release?.npm && release.v8, `Missing Node ${major} metadata`);
		return {
			url: `https://nodejs.org/en/download/archive/v${major}`,
			major,
			facts: [release.npm, release.v8],
		};
	});
	assert(pages[0]);
	return {
		url: pages[0].url,
		goal: "我们准备把 CI 从 Node 22 升到 24。帮我从官网的下载归档核实一下，这两个大版本最新一版分别自带哪个版本的 npm 和 V8？给我一张对照表，每行一个 Node 大版本，版本号写全。",
		pages,
		links: [],
	};
}

async function wheel(): Promise<PublicTask> {
	const url = "https://pypi.org/project/httpx/";
	const project: { urls: { filename: string; digests: { sha256: string } }[] } =
		await snapshot("https://pypi.org/pypi/httpx/json");
	const file = project.urls.find((f) =>
		/^httpx-[\d.]+-py3-none-any\.whl$/.test(f.filename),
	);
	assert(
		file && /^[a-f0-9]{64}$/.test(file.digests.sha256),
		"Missing HTTPX wheel metadata",
	);
	return {
		url,
		goal: "我要把 httpx 离线带进内网。帮我在 PyPI 核对当前稳定版通用 Python 3 wheel 的完整文件名和 SHA-256，别拿源码包的。只查信息，别下载。",
		pages: [{ url, facts: [file.filename, file.digests.sha256] }],
		fragments: ["files", file.filename],
		links: [
			"Release files",
			"Release files. Focus will be moved to the release files panel.",
			`Details for ${file.filename}`,
		],
	};
}

export const publicTasks = { bili, node, wheel };
export type PublicName = keyof typeof publicTasks;

export function allowedPage(task: PublicTask, url: string) {
	return task.pages.some(
		(p) =>
			p.url === url ||
			task.fragments?.some((fragment) => url === `${p.url}#${fragment}`),
	);
}

export type Observation = { url: string; text: string };
export function missing(
	task: PublicTask,
	answer: string,
	observations: Observation[],
) {
	const problems: string[] = [];
	const clean = (s: string) => s.replace(/\s+/gu, "");
	for (const { url, facts, major } of task.pages) {
		const seen = observations.filter((o) => o.url.split("#")[0] === url);
		const contains = (s: string, f: string) =>
			major
				? s.match(/\d+(?:\.\d+)+/g)?.includes(f)
				: clean(s).includes(clean(f));
		for (const fact of facts)
			if (!seen.some((o) => contains(o.text, fact)))
				problems.push(`not observed on ${url}: ${fact}`);
		if (major) {
			if (
				!answer
					.split("\n")
					.some(
						(line) =>
							new RegExp(`(?:^|[^0-9.])${major}(?![0-9])`).test(line) &&
							facts.every((f) => contains(line, f)),
					)
			)
				problems.push(`incorrect row: Node ${major}`);
		} else {
			for (const fact of facts)
				if (!contains(answer, fact)) problems.push(`missing answer: ${fact}`);
			if (
				task.fragments &&
				answer
					.match(/[a-f0-9]{64}/gi)
					?.some((digest) => !facts.includes(digest))
			)
				problems.push("conflicting checksum");
		}
	}
	return problems;
}
