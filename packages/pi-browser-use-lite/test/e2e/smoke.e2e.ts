/** 真浏览器冒烟：工具、桥、扩展和 Chromium 全是真的，只有页面是本地的。不用模型。 */

import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildConfig } from "../../src/config/validate.ts";
import { createTargetHolder } from "../../src/extension/target.ts";
import { createBrowser } from "../../src/tools/index.ts";
import { launchBrowser } from "../helpers/isolated-browser.ts";
import { listenFetchable } from "../helpers/listen.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
const TYPES = new Map([
	[".html", "text/html; charset=utf-8"],
	[".css", "text/css; charset=utf-8"],
	[".js", "text/javascript; charset=utf-8"],
	[".csv", "text/csv"],
]);

/** 本地页面。`OTHER` 换成同一服务的另一个源，用来做跨域 iframe。 */
const PAGES: Record<string, string> = {
	home: `<title>Home</title><h1>Home</h1><a href="next">Next</a><a href="report.csv" download>Export</a>
<select aria-label="City"><option>Paris</option><option>Tokyo</option></select><output id="log"></output>
<button onclick="log.textContent=confirm('Delete it?')?'deleted':'kept'">Delete</button>
<button onclick="setTimeout(()=>{log.textContent=confirm('Late?')?'late yes':'late no'},600)">Later</button>
<script>document.querySelector("select").onchange=e=>{log.textContent="city "+e.target.value}</script>`,
	next: `<title>Next</title><h1>Next</h1><script>alert("Welcome")</script>`,
	outer: `<title>Outer</title><p>top</p><div style="height:2500px"></div><iframe src="OTHER/middle" width="700" height="500"></iframe>`,
	middle: `<title>Middle</title><p>middle</p><div style="height:900px"></div><iframe src="ORIGIN/inner" width="400" height="200"></iframe>`,
	picker: `<title>Picker</title><div id="s" role="combobox" tabindex="0" aria-label="Carrier" aria-expanded="false" style="width:200px;border:1px solid">Slow</div>
<output id="log"></output><p tabindex="0" role="button" aria-label="Plain">plain</p><script>s.onclick=()=>{s.setAttribute("aria-expanded","true");setTimeout(()=>{const l=document.createElement("div");l.setAttribute("role","listbox");l.style="position:fixed;top:60px;left:8px;background:#fff";
for(const n of ["Slow","Fast","Fast plus"]){const o=document.createElement("div");o.setAttribute("role","option");o.textContent=n;o.onclick=e=>{s.textContent=n;log.textContent="carrier "+n+" "+e.isTrusted;l.remove();s.setAttribute("aria-expanded","false")};l.append(o)}document.body.append(l)},300)}</script>`,
	inner: `<title>Inner</title><p>Total 42</p><input aria-label="Card"><button onclick="this.textContent=event.isTrusted?'Paid '+document.querySelector('input').value:'fake'">Pay</button>`,
	spot: `<title>Spot</title><body style="margin:0;height:3000px"><canvas width="1200" height="2000"></canvas><script>
const c=document.querySelector("canvas"),g=c.getContext("2d");g.fillStyle="#f00";g.fillRect(300,1200,40,40);scrollTo(0,1000);
c.onclick=e=>{document.title=e.offsetX>=300&&e.offsetX<340&&e.offsetY>=1200&&e.offsetY<1240?"hit":"miss "+e.offsetX+","+e.offsetY}</script>`,
};

let server: Server;
let origin: string;

beforeAll(async () => {
	server = createServer(async (request, response) => {
		const name = (request.url ?? "/").slice(1);
		const page = PAGES[name];
		if (page !== undefined) {
			response.setHeader("content-type", "text/html; charset=utf-8");
			response.end(
				page
					.replaceAll("OTHER", origin.replace("127.0.0.1", "localhost"))
					.replaceAll("ORIGIN", origin),
			);
			return;
		}
		if (name === "report.csv") {
			response.setHeader("content-type", "text/csv");
			response.end("a,b\n1,2\n");
			return;
		}
		const file = resolve(join(FIXTURES, name));
		const body = file.startsWith(FIXTURES)
			? await readFile(file).catch(() => undefined)
			: undefined;
		if (body)
			response.setHeader("content-type", TYPES.get(extname(name)) ?? "");
		else response.statusCode = 404;
		response.end(body);
	});
	origin = `http://127.0.0.1:${await listenFetchable(server)}`;
});
afterAll(async () => {
	server.closeAllConnections();
	await new Promise((done) => server.close(done));
});

function useBrowser(options?: { scale?: number }) {
	let launched: Awaited<ReturnType<typeof launchBrowser>>;
	let browser: ReturnType<typeof createBrowser>;
	beforeAll(async () => {
		launched = await launchBrowser(options);
		browser = createBrowser({
			bridge: launched.bridge,
			config: buildConfig({}, launched.downloads, []),
			target: createTargetHolder(),
		});
	});
	afterAll(() => launched?.close());
	return async (...steps: unknown[]) => {
		const { content, isError } = await browser.execute(
			{ steps },
			{
				sessionKey: "smoke",
				images: true,
				signal: AbortSignal.timeout(60_000),
			},
		);
		const [{ text }, ...images] = content;
		return { text, images, isError };
	};
}

describe("live: browser", () => {
	const run = useBrowser();

	it("点击和键盘都是可信输入", async () => {
		await run(
			["open", `${origin}/01-is-trusted-click.html`],
			["click", "css:#go"],
		);
		const verdict = await run([
			"eval",
			"document.getElementById('__verdict').textContent",
		]);
		expect(verdict.text).toBe("PASS");

		await run(["open", `${origin}/inner`]);
		const typed = await run(
			["type", "Card", "old"],
			["type", "Card", "4242", true],
			["click", "Pay"],
		);
		expect(typed.text).toContain("Paid 4242");
	});

	it("shadow root 里的元素读得到，也点得动", async () => {
		const seen = await run(
			["open", `${origin}/02-shadow-heavy.html`],
			["read", "Open 7"],
		);
		const ref = /(@\d+) button Open 7\b/.exec(seen.text)?.[1];
		expect(ref, seen.text).toBeDefined();
		await run(["click", ref]);
		expect((await run(["eval", "globalThis.__clicked"])).text).toBe("Open 7");
	});

	it("confirm 让点击立即返回，回答后才看到结果；稍晚弹出的也一样", async () => {
		await run(["open", `${origin}/home`]);
		const asked = await run(["click", "Delete"]);
		expect(asked).toMatchObject({ isError: false });
		expect(asked.text).toContain("confirm: Delete it?");
		const blocked = await run(["read"]);
		expect(blocked).toMatchObject({ isError: true });
		expect(blocked.text).toContain('["dialog",true]');
		expect((await run(["dialog", true])).text).toContain("deleted");

		const batch = await run(["click", "Delete"], ["dialog", false], ["read"]);
		expect(batch.text).toContain("kept");

		expect((await run(["click", "Later"])).text).toContain("confirm: Late?");
		expect((await run(["dialog", true])).text).toContain("late yes");
	});

	it("加载时的 alert 不会卡住页面，后退和前进照常", async () => {
		const opened = await run(["open", `${origin}/home`], ["click", "Next"]);
		expect(opened.text).toContain("alert: Welcome");
		expect((await run(["go", "back"])).text).toContain("Home");
		expect((await run(["go", "forward"])).text).toContain("Next");
		expect(await run(["go", "forward"])).toMatchObject({ isError: true });
	});

	it("下拉框看得到选项，按名称选中并触发页面事件", async () => {
		const seen = await run(["open", `${origin}/home`]);
		expect(seen.text).toContain("combobox City = Paris [Paris · Tokyo]");
		expect((await run(["type", "City", "tokyo"])).text).toContain("city Tokyo");
		const wrong = await run(["type", "City", "Rome"]);
		expect(wrong).toMatchObject({ isError: true });
		expect(wrong.text).toContain("Paris · Tokyo");
	});

	it("自绘下拉框也按名称选，选项不存在时列出来", async () => {
		await run(["open", `${origin}/picker`]);
		const picked = await run(["type", "Carrier", "fast"], ["read"]);
		expect(picked.text).toContain('selected "Fast"');
		expect(picked.text).toContain("carrier Fast true");
		const wrong = await run(["type", "Carrier", "Rocket"]);
		expect(wrong).toMatchObject({ isError: true });
		expect(wrong.text).toContain("Slow · Fast · Fast plus");
	});

	it("往不能输入的地方打字会明说", async () => {
		await run(["open", `${origin}/picker`]);
		expect((await run(["type", "Plain", "x"])).text).toContain(
			"no text field had the focus",
		);
	});

	it("下载后给出能直接读的文件路径", async () => {
		const { text } = await run(["open", `${origin}/home`], ["click", "Export"]);
		const path = /downloaded: (.+) \(8 bytes\)/.exec(text)?.[1];
		expect(path, text).toBeDefined();
		expect(await readFile(path as string, "utf8")).toBe("a,b\n1,2\n");
	});

	it("两层跨域 iframe 里、折叠线以下的控件能读、能填、能点", async () => {
		const seen = await run(["open", `${origin}/outer`], ["read"]);
		expect(seen.text).toContain("Total 42");
		const typed = await run(["type", "Card", "4242", true]);
		expect(typed.text).toContain("value set as given");
		expect((await run(["click", "Pay"])).text).toContain("Paid 4242");
	});
});

describe("live: high-DPI screen", () => {
	const run = useBrowser({ scale: 1.5 });

	it("截图直接交给模型，图上量到的位置就是点击坐标", async () => {
		await run(["open", `${origin}/spot`]);
		const { images } = await run(["shot"]);
		const [image] = images;
		const png = Buffer.from(image?.data ?? "", "base64");
		const size = await run([
			"eval",
			"[document.documentElement.clientWidth, innerHeight]",
		]);
		// 视口宽度可能带小数，取整差一像素。
		const [width, height] = JSON.parse(size.text) as [number, number];
		expect(Math.abs(png.readUInt32BE(16) - width)).toBeLessThanOrEqual(1);
		expect(Math.abs(png.readUInt32BE(20) - height)).toBeLessThanOrEqual(1);

		// 让页面自己在图上找红块，相当于模型看图取坐标。
		const spot = await run([
			"eval",
			`(async () => {
	const image = new Image();
	image.src = "data:image/png;base64,${image?.data}";
	await image.decode();
	const canvas = new OffscreenCanvas(image.width, image.height);
	const context = canvas.getContext("2d");
	context.drawImage(image, 0, 0);
	const { data } = context.getImageData(0, 0, image.width, image.height);
	for (let i = 0; i < data.length; i += 4)
		if (data[i] > 200 && data[i + 1] < 50) {
			const at = i / 4;
			return (at % image.width) + 5 + "," + (Math.floor(at / image.width) + 5);
		}
})()`,
		]);
		await run(["click", `xy:${spot.text}`]);
		expect((await run(["eval", "document.title"])).text).toBe("hit");
	});
});
