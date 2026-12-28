import { describe, expect, it } from "vitest";
import {
	extractTitle,
	htmlExtractor,
	htmlToText,
} from "../../src/extractors/html.ts";
import type { ExtractorContext } from "../../src/extractors/types.ts";
import { createHttpClient } from "../../src/http/index.ts";
import { startTrackedStubServer } from "../stub.ts";

const FIXTURE = `<!doctype html>
<html>
<head>
<title>  示例 &amp; 标题  </title>
<style>.hidden { color: red; }</style>
<script type="text/javascript">console.log("noise");</script>
</head>
<body>
<h1>标题一</h1>
<p>第一段&nbsp;文本 &lt;tag&gt; &#x4E2D;&#25991;</p>
<noscript>请开启 JS</noscript>
<div>第二段<br>换行</div>
</body>
</html>`;

function makeContext(): ExtractorContext {
	return {
		http: createHttpClient({
			timeoutMs: 5_000,
			userAgent: "pi-web-search-lite/test",
		}),
		apiKeys: {},
		minChars: 0,
		maxCharsPerPage: 150_000,
	};
}

describe("extractTitle", () => {
	it("抽取 title 并解实体、压空白", () => {
		expect(extractTitle(FIXTURE)).toBe("示例 & 标题");
	});

	it("没有 title 时返回 undefined", () => {
		expect(extractTitle("<html><body>hi</body></html>")).toBeUndefined();
	});
});

describe("htmlToText", () => {
	it("剥离 script/style/noscript，块级标签转换行，解实体，压空白", () => {
		const text = htmlToText(FIXTURE);

		expect(text).toContain("标题一");
		expect(text).toContain("第一段 文本 <tag> 中文");
		expect(text).toContain("第二段\n换行");
		expect(text).not.toContain("console.log");
		expect(text).not.toContain("color: red");
		expect(text).not.toContain("请开启 JS");
		expect(text).not.toContain("<h1>");
		expect(text).not.toContain("</p>");
		expect(text).not.toContain("<div>");
		expect(text).not.toMatch(/\n{3,}/);
		expect(text).not.toMatch(/ {2,}/);
	});

	it("标题转成 Markdown，去掉锚点符号，长页目录才认得出来", () => {
		expect(
			htmlToText(
				'<h2 id="a">Row <em>locks</em><a href="#a">¶</a></h2><p>Text</p><h3></h3>',
			),
		).toBe("## Row locks\nText");
	});

	it("代码块保留缩进与空行，高亮标签不插空格", () => {
		expect(
			htmlToText(
				'<pre><span class="k">def</span> <span>f</span>():\n    <b>return</b> a&lt;b&gt;\n\nf()\n</pre><p>after</p>',
			),
		).toBe("```\ndef f():\n    return a<b>\n\nf()\n```\nafter");
		expect(htmlToText("<pre><div>  one</div><div>two</div></pre>")).toBe(
			"```\n  one\ntwo\n```",
		);
		expect(htmlToText("<pre>```js\nx\n```</pre>")).toBe(
			"````\n```js\nx\n```\n````",
		);
	});

	it("数据表按行输出，空格子与跨行跨列不错位", () => {
		const html = `<table><caption>Locks</caption>
			<tr><th rowspan="2">Mode</th><th colspan="2">Held</th></tr>
			<tr><th>S</th><th>X</th></tr>
			<tr><td><p>S</p></td><td></td><td>no &lt;b&gt; &amp;amp;</td></tr>
			<tr><td>X<td>no<td>no
		</table>`;
		expect(htmlToText(html)).toBe(
			"Locks\nMode | Held |\nMode | S | X\nS | | no <b> &amp;\nX | no | no",
		);
	});

	it("源码里的折行不拆开句子", () => {
		expect(htmlToText("<p>the top-level\n\tentry\n<b>point</b></p>")).toBe(
			"the top-level entry point",
		);
	});

	it("排版用的表格按普通正文处理", () => {
		expect(
			htmlToText(
				"<table><tr><td><h1>Title</h1><p>One</p><p>Two</p></td></tr></table>",
			),
		).toBe("# Title\nOne\nTwo");
	});

	it("列表项带标记，上标不与底数连成一个数", () => {
		expect(
			htmlToText(
				"<ul><li><p>2<sup>10</sup></p></li><li>x<sup>[1]</sup></li></ul>",
			),
		).toBe("- 2^10\n- x[1]");
	});

	it("解码常见命名实体，只解一次，大小写不同的分开", () => {
		expect(
			htmlToText(
				"<p>a&mdash;b&hellip; it&rsquo;s &Eacute;&eacute; &Omega;&omega; &amp;lt; &#38;lt; &unknown;</p>",
			),
		).toBe("a—b… it’s Éé Ωω &lt; &lt; &unknown;");
	});

	it("属性里的 > 不会漏进正文", () => {
		expect(htmlToText('<p><img alt="a > b">text</p>')).toBe("text");
	});

	it("列表项里的代码块独占一行，后面的标题仍能识别", () => {
		expect(htmlToText("<li><pre>a\nb</pre></li><h2>Next</h2>")).toBe(
			"```\na\nb\n```\n## Next",
		);
	});

	it.each([
		"<h1>",
		"<pre>",
		"<nav>",
		"<table>",
		"<sup><b>",
		'<a href="',
		"<!--",
	])("大量未闭合的 %s 不会拖住会话", (piece) => {
		const started = performance.now();
		htmlToText(piece.repeat(50_000));
		expect(performance.now() - started).toBeLessThan(2_000);
	});

	it("未闭合的噪音标签不吞掉后面的正文", () => {
		expect(htmlToText("<nav><p>Body</p>")).toBe("Body");
	});

	it("大小写混写的标签同样处理", () => {
		const text = htmlToText("<P>A</P><SCRIPT>bad()</SCRIPT><DIV>B</DIV>");

		expect(text).toBe("A\nB");
	});

	it("定义列表等块级标签也产生换行", () => {
		expect(htmlToText("<dl><dt>术语</dt><dd>解释</dd></dl>")).toBe(
			"术语\n解释",
		);
	});

	it("非法码点（NUL / 孤立代理）被丢弃", () => {
		expect(htmlToText("A&#0;B&#xD800;C")).toBe("ABC");
	});

	it("剥离注释、内联 svg 以及导航/页脚噪音，仅剩主文", () => {
		const html =
			"<!-- secret > comment --><nav>Home Docs</nav><svg><title>Icon</title></svg><main><p>Real body</p></main><footer>Copyright</footer>";

		expect(htmlToText(html)).toBe("Real body");
	});

	it("正文整个都在被剥标签里时退回未剥版本", () => {
		expect(htmlToText("<nav>Only content here</nav>")).toBe(
			"Only content here",
		);
	});
});

describe("htmlExtractor", () => {
	it("keeps code, indentation and entity literals in Markdown", async () => {
		const body = "    Array<T> &amp; <script>sample</script>";
		const stub = await startTrackedStubServer(() => ({
			contentType: "text/markdown; charset=utf-8",
			body,
		}));
		expect(
			(await htmlExtractor.extract(stub.base, makeContext())).content,
		).toBe(body);
	});
	it("通过 http 抓取并返回正文与标题", async () => {
		const stub = await startTrackedStubServer(() => ({
			contentType: "text/html; charset=utf-8",
			body: FIXTURE,
		}));

		const page = await htmlExtractor.extract(
			`${stub.base}/page`,
			makeContext(),
		);

		expect(page.url).toBe(`${stub.base}/page`);
		expect(page.title).toBe("示例 & 标题");
		expect(page.content).toContain("第一段 文本 <tag> 中文");
	});

	it("二进制内容类型直接抛错", async () => {
		const stub = await startTrackedStubServer(() => ({
			contentType: "application/pdf",
			body: "%PDF-1.4",
		}));

		await expect(
			htmlExtractor.extract(`${stub.base}/file.pdf`, makeContext()),
		).rejects.toThrow(/unsupported content type/);
	});
});
