/** 点击引出的下载。CDP 说得清是哪个标签发起的，chrome.downloads 说得清存到了哪里。 */

/** 小文件多半在这段时间内下完。更大的报进行中，不让动作干等。 */
const FINISH_MS = 5_000;
const POLL_MS = 100;

/** tabId → 还没报告的下载地址。 */
const begun = new Map();

globalThis.chrome?.debugger?.onEvent?.addListener(
	({ tabId } = {}, method, params) => {
		if (method !== "Page.downloadWillBegin") return;
		begun.set(tabId, [...(begun.get(tabId) ?? []), params.url]);
	},
);
globalThis.chrome?.tabs?.onRemoved?.addListener((tabId) => begun.delete(tabId));

async function find(url) {
	const items = await chrome.downloads.search({
		url,
		orderBy: ["-startTime"],
		limit: 1,
	});
	return items[0];
}

async function finished(url) {
	const deadline = Date.now() + FINISH_MS;
	for (;;) {
		const item = await find(url);
		if ((item && item.state !== "in_progress") || Date.now() > deadline)
			return item;
		await new Promise((resolve) => setTimeout(resolve, POLL_MS));
	}
}

function describe(url, item) {
	if (!item?.filename) return `download started: ${url}`;
	if (item.state === "complete")
		return `downloaded: ${item.filename} (${item.fileSize} bytes)`;
	if (item.state === "interrupted")
		return `download failed: ${item.filename} ${item.error ?? ""}`.trim();
	return `downloading: ${item.filename}`;
}

/** 取走这个标签还没报告的下载，每个一行。 @param {number} tabId 标签 id */
export async function takeDownloads(tabId) {
	const urls = begun.get(tabId);
	begun.delete(tabId);
	if (!urls) return [];
	return await Promise.all(
		urls.map(async (url) =>
			describe(url, chrome.downloads ? await finished(url) : undefined),
		),
	);
}
