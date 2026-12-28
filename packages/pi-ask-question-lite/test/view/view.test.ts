import {
	stripTerminalSequences,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import type { Question } from "../../src/schema/index.ts";
import type { Action, Session } from "../../src/state/index.ts";
import { createSession, reduce } from "../../src/state/index.ts";
import type { PanelStyle } from "../../src/view/index.ts";
import {
	callLabels,
	expandedLines,
	renderPanel as render,
	resultLines,
	summarize,
} from "../../src/view/index.ts";

const style: PanelStyle = {
	accent: (text) => text,
	muted: (text) => text,
	bold: (text) => text,
	width: (text) => visibleWidth(text),
	truncate: (text, width) => truncateToWidth(text, width, "…"),
	wrap: (text, width) => wrapTextWithAnsi(text, width),
	markdown: (text, width) =>
		text.split("\n").map((line) => truncateToWidth(line, width, "…")),
};

/** 带真 ANSI 的 style：颜色序列的存留本身就是要验的行为。 */
const colored: PanelStyle = {
	...style,
	accent: (text) => `\x1b[35m${text}\x1b[39m`,
	muted: (text) => `\x1b[2m${text}\x1b[22m`,
	bold: (text) => `\x1b[1m${text}\x1b[22m`,
};

const renderPanel = (...args: Parameters<typeof render>): string[] =>
	render(...args).lines;
const plain = (lines: string[]): string[] =>
	lines.map((line) => stripTerminalSequences(line));

function question(
	text: string,
	labels: string[],
	extra: Partial<Question> = {},
): Question {
	return {
		question: text,
		multiSelect: false,
		options: labels.map((label) => ({ label })),
		...extra,
	};
}

function apply(session: Session, ...actions: Action[]): Session {
	return actions.reduce(reduce, session);
}

const downs = (count: number): Action[] =>
	Array.from({ length: count }, () => ({ kind: "down" as const }));

const layout = {
	width: 100,
	height: 40,
	keys: { annotate: "e", submitEarly: "ctrl+enter", collapse: "ctrl+]" },
	showHints: true,
	minSideBySideWidth: 100,
};

describe("renderPanel", () => {
	it("顶部一条 dim 通栏分割线，其下 Tab、题干、选项与提示都贴第 0 列，单题不画 Tab 栏", () => {
		const session = createSession([question("Which one?", ["A", "B"])]);
		const lines = renderPanel(session, { ...layout, width: 60 }, colored);
		expect(lines[0]).toBe(`\x1b[2m${"─".repeat(60)}\x1b[22m`);
		const text = plain(lines);
		expect(text[1]).toBe("Which one?");
		expect(text[2]).toBe("› 1. A");
		expect(text.at(-1)).toBe(
			"enter pick · e note · ctrl+] collapse · esc abort",
		);
		expect(text.some((line) => line.includes("Q1"))).toBe(false);
	});

	it("顶部分割线严格按 render(width) 铺满，窄屏与并排都不缺右侧", () => {
		const session = createSession([
			{
				question: "Pick",
				multiSelect: false,
				options: [{ label: "A", preview: "p" }, { label: "B" }],
			},
		]);
		for (const width of [1, 2, 5, 8, 40, 80, 100, 120]) {
			for (const minSideBySideWidth of [0, 100]) {
				const [top] = renderPanel(
					session,
					{ ...layout, width, height: 20, minSideBySideWidth },
					style,
				);
				expect(top).toBe("─".repeat(width));
			}
		}
	});

	it("题干按宽折行，tabLabel 只做 Tab 标签", () => {
		const session = createSession([
			{
				question: "Which one?\r\nExtra context line",
				tabLabel: "MyTitle\nSecond",
				multiSelect: false,
				options: [{ label: "A\n隐藏的第二行" }, { label: "C" }],
			},
			question("Next question", ["D", "E"], { tabLabel: "Later" }),
		]);
		const lines = plain(renderPanel(session, { ...layout, width: 60 }, style));
		expect(lines).toContain("Which one?");
		expect(lines).toContain("Extra context line");
		expect(lines.some((line) => line.includes("1 MyTitle"))).toBe(true);
		expect(lines.some((line) => line.includes("2 Later"))).toBe(true);
		expect(lines.some((line) => line.includes("隐藏的第二行"))).toBe(false);
		expect(lines).toContain("› 1. A");
	});

	it("当前 Tab 用 accent 加粗加括号，其余 Tab 用 dim", () => {
		const session = apply(
			createSession([
				question("First", ["A", "B"], { tabLabel: "风格" }),
				question("Second", ["C", "D"], { tabLabel: "细节" }),
			]),
			{ kind: "nextQuestion" },
		);
		const tabs = renderPanel(session, layout, colored)[1];
		expect(tabs).toContain("\x1b[35m\x1b[1m[2 细节]");
		expect(tabs).toContain("\x1b[2m1 风格\x1b[22m");
	});

	it("已答的 Tab 段带 ✓", () => {
		const session = apply(
			createSession([
				question("First", ["A", "B"], { tabLabel: "First" }),
				question("Second", ["C", "D"], { tabLabel: "Second" }),
			]),
			{ kind: "confirm" },
		);
		const tabs = plain(renderPanel(session, layout, style))[1];
		expect(tabs).toContain("✓ 1 First");
		expect(tabs).toContain("2 Second");
	});

	it("单选用 › 与 ✓ 标记，不画 ○/●", () => {
		let session = createSession([
			question("One", ["A", "B"], { tabLabel: "One" }),
			question("Two", ["C", "D"], { tabLabel: "Two" }),
		]);
		session = apply(
			session,
			{ kind: "down" },
			{ kind: "confirm" },
			{ kind: "prevQuestion" },
			{ kind: "up" },
		);
		const lines = plain(renderPanel(session, { ...layout, width: 60 }, style));
		expect(lines).toContain("› 1. A");
		expect(lines).toContain("✓ 2. B");
		expect(lines.join("\n")).not.toMatch(/[○●>]/);
	});

	it("多选用 ■/□ 标勾选，光标行带 ›", () => {
		const session = apply(
			createSession([question("Pick many", ["A", "B"], { multiSelect: true })]),
			{ kind: "confirm" },
		);
		const lines = plain(renderPanel(session, { ...layout, width: 60 }, style));
		expect(lines).toContain("› ■ 1. A");
		expect(lines).toContain("  □ 2. B");
	});

	it("多选末尾有 Confirm 行：平时 dim，聚焦高亮", () => {
		const session = createSession([
			question("Pick many", ["A", "B"], { multiSelect: true }),
		]);
		const idle = renderPanel(session, { ...layout, width: 60 }, colored);
		expect(idle.join("\n")).toContain("\x1b[2m       → Confirm\x1b[22m");

		const focused = apply(session, ...downs(3));
		expect(focused.focus).toEqual({ kind: "confirm" });
		const lines = renderPanel(focused, { ...layout, width: 60 }, colored);
		expect(lines.join("\n")).toContain("\x1b[35m›      → Confirm");
	});

	it("只有 1 个选项的多选题：Confirm 行照常在，Enter 只勾选不推进", () => {
		const session = createSession([
			question("Only one", ["A"], { multiSelect: true }),
		]);
		const lines = plain(renderPanel(session, { ...layout, width: 60 }, style));
		expect(lines).toContain("› □ 1. A");
		expect(lines).toContain("       → Confirm");

		const picked = apply(session, { kind: "confirm" });
		expect(picked.selected[0]).toEqual([0]);
		expect(picked.phase.kind).toBe("list");

		const finished = apply(picked, ...downs(2), { kind: "confirm" });
		expect(finished.phase.kind).toBe("done");
	});

	it("Custom 未聚焦 dim，聚焦高亮", () => {
		const session = createSession([question("Q", ["A", "B"])]);
		const idle = plain(renderPanel(session, { ...layout, width: 60 }, style));
		expect(idle).toContain("     + Custom…");

		const focused = apply(session, ...downs(2));
		expect(focused.focus).toEqual({ kind: "custom" });
		expect(
			renderPanel(focused, { ...layout, width: 60 }, colored).join("\n"),
		).toContain("\x1b[35m›    + Custom…");
	});

	it("Custom 行预览草稿，而不是已提交的文本", () => {
		const session: Session = {
			...createSession([question("Q", ["A", "B"])]),
			customs: ["原答案"],
			customDrafts: ["新草稿"],
		};
		expect(renderPanel(session, layout, style)).toContain(
			"     + Custom: 新草稿",
		);
	});

	it("Custom 与 Confirm 的正文对齐选项 label 列，光标留在第 0 列", () => {
		const single = plain(
			renderPanel(
				createSession([question("Q", ["A", "B"])]),
				{ ...layout, width: 60 },
				style,
			),
		);
		const label = single
			.find((line) => line.startsWith("› 1. A"))
			?.indexOf("A");
		expect(label).toBe(5);
		expect(single.find((line) => line.includes("+ Custom…"))).toBe(
			`${" ".repeat(5)}+ Custom…`,
		);

		const multi = plain(
			renderPanel(
				createSession([question("Q", ["A", "B"], { multiSelect: true })]),
				{ ...layout, width: 60 },
				style,
			),
		);
		const box = multi.find((line) => line.includes("1. A"))?.indexOf("A");
		expect(box).toBe(7);
		expect(multi.find((line) => line.includes("+ Custom…"))).toBe(
			`${" ".repeat(7)}+ Custom…`,
		);
		expect(multi.find((line) => line.includes("→ Confirm"))).toBe(
			`${" ".repeat(7)}→ Confirm`,
		);
	});

	it("reason 与已落地的 note 缩进到 label 列", () => {
		const session = apply(
			createSession([
				{
					question: "Pick",
					multiSelect: false,
					options: [{ label: "A", reason: "reason A" }, { label: "B" }],
				},
				question("Next", ["C", "D"]),
			]),
			{ kind: "annotate" },
			{ kind: "commitNote", text: "选 A" },
			{ kind: "prevQuestion" },
		);
		const lines = plain(renderPanel(session, { ...layout, width: 60 }, style));
		expect(lines).toContain("     reason A");
		expect(lines).toContain("     ↳ 选 A");
	});

	it("多选每个选项的 note 各自挂在它下面", () => {
		const session = apply(
			createSession([question("Pick", ["A", "B"], { multiSelect: true })]),
			{ kind: "annotate" },
			{ kind: "commitNote", text: "A 的理由" },
			{ kind: "down" },
			{ kind: "annotate" },
			{ kind: "commitNote", text: "B 的理由" },
		);
		const lines = plain(renderPanel(session, { ...layout, width: 60 }, style));
		expect(lines.indexOf("       ↳ A 的理由")).toBe(
			lines.indexOf("  ■ 1. A") + 1,
		);
		expect(lines.indexOf("       ↳ B 的理由")).toBe(
			lines.indexOf("› ■ 2. B") + 1,
		);
	});

	it("重新编辑已落地的 note 时只画输入行，不重复旧值", () => {
		const session = apply(
			createSession([question("Pick", ["A", "B"], { multiSelect: true })]),
			{ kind: "annotate" },
			{ kind: "commitNote", text: "旧理由" },
			{ kind: "annotate" },
		);
		const lines = plain(
			renderPanel(
				session,
				{ ...layout, width: 60, editorLines: () => ["新理由"] },
				style,
			),
		);
		expect(lines.filter((line) => line.includes("理由"))).toEqual([
			"       ↳ 新理由",
		]);
	});

	it("多选 note 就地编辑：输入行挂在该选项下方，焦点不跳走", () => {
		const session = apply(
			createSession([question("Pick", ["A", "B"], { multiSelect: true })]),
			{ kind: "down" },
			{ kind: "annotate" },
		);
		const lines = plain(
			renderPanel(
				session,
				{ ...layout, width: 60, editorLines: () => ["写 B 的理由"] },
				style,
			),
		);
		const option = lines.indexOf("› □ 2. B");
		expect(option).toBeGreaterThan(-1);
		expect(lines[option + 1]).toBe("       ↳ 写 B 的理由");
	});

	it("note 就地编辑：输入行紧跟该选项（reason 之后），不再有占行提示", () => {
		const session = apply(
			createSession([
				{
					question: "Pick",
					multiSelect: false,
					options: [{ label: "A" }, { label: "B", reason: "reason B" }],
				},
			]),
			{ kind: "down" },
			{ kind: "annotate" },
		);
		expect(session.phase).toMatchObject({ kind: "note", option: 1 });
		const lines = plain(
			renderPanel(
				session,
				{ ...layout, width: 60, editorLines: () => ["写了一半"] },
				style,
			),
		);
		const option = lines.indexOf("› 2. B");
		expect(option).toBeGreaterThan(-1);
		expect(lines[option + 1]).toBe("     reason B");
		expect(lines[option + 2]).toBe("     ↳ 写了一半");
		expect(lines.some((line) => line.includes("note for option"))).toBe(false);
	});

	it("编辑 note 时该选项保持高亮", () => {
		const session = apply(createSession([question("Pick", ["A", "B"])]), {
			kind: "annotate",
		});
		const lines = renderPanel(
			session,
			{ ...layout, width: 60, editorLines: () => ["x"] },
			colored,
		);
		expect(lines.join("\n")).toContain("\x1b[35m› 1. A");
	});

	it("custom 编辑：留着高亮的 › + Custom 行，输入行用 ▎ 竖条且没有边框", () => {
		const session = apply(
			createSession([question("Q", ["A", "B"])]),
			...downs(2),
			{ kind: "confirm" },
		);
		expect(session.phase).toEqual({ kind: "custom", initial: "" });
		const lines = plain(
			renderPanel(
				session,
				{
					...layout,
					width: 60,
					editorLines: () => ["第一行", "第二行"],
				},
				style,
			),
		);
		expect(lines).toContain("›    + Custom");
		expect(lines).toContain("▎ 第一行");
		expect(lines).toContain("▎ 第二行");
		expect(lines.filter((line) => line.includes("─")).length).toBe(1);
	});

	it("并排时右栏从题干那一行就顶对齐，竖线 dim，不画 Preview 标头", () => {
		const session = createSession([
			{
				question: "Pick",
				multiSelect: false,
				options: [
					{ label: "A", preview: "line one\nline two" },
					{ label: "B" },
				],
			},
		]);
		const raw = renderPanel(
			session,
			{ ...layout, width: 120, minSideBySideWidth: 100 },
			colored,
		);
		const lines = plain(raw);
		// 左栏按 Custom 行收到 14 列，再留 2 格呼吸，右栏在题干那行就开始画。
		expect(lines[1]).toBe(`Pick${" ".repeat(12)}│ line one`);
		expect(lines[2]).toBe(`› 1. A${" ".repeat(10)}│ line two`);
		expect(raw[1]).toContain("\x1b[2m│\x1b[22m");
		expect(lines.some((line) => line.includes("Preview"))).toBe(false);
		for (const line of raw) expect(visibleWidth(line)).toBeLessThanOrEqual(120);
	});

	it("并排右栏按 preview 自己的行宽收，短 preview 不拉满", () => {
		const session = createSession([
			{
				question: "Pick",
				multiSelect: false,
				options: [{ label: "A", preview: "p" }, { label: "B" }],
			},
		]);
		const lines = plain(
			renderPanel(
				session,
				{ ...layout, width: 120, minSideBySideWidth: 100 },
				style,
			),
		);
		// 左栏照旧 14 列，右栏取到下限 12：整行到 "p" 就收，不再补到 120 列。
		expect(lines[1]).toBe(`Pick${" ".repeat(12)}│ p`);
		expect(visibleWidth(lines[1] ?? "")).toBe(19);
	});

	it("并排两栏按内容分宽：左栏窄时余列全给 preview，左栏宽时两栏各半", () => {
		const render = (width: number, label: string) =>
			plain(
				renderPanel(
					createSession([
						{
							question: "Pick",
							multiSelect: false,
							options: [{ label, preview: "word ".repeat(40) }, { label: "B" }],
						},
					]),
					{ ...layout, width, minSideBySideWidth: 100 },
					style,
				),
			);
		// 左栏只要 14 列，剩下的 181 列全归 preview。
		const narrow = render(200, "A");
		expect(narrow[1]?.indexOf("│")).toBe(16);
		// 左栏的 label 要 65 列，96 列装不下两栏：各分 48 列，竖线落在第 50 列。
		const wide = render(100, "L".repeat(60));
		expect(wide[1]?.indexOf("│")).toBe(50);
		expect(
			visibleWidth(wide[1]?.slice((wide[1]?.indexOf("│") ?? 0) + 2) ?? ""),
		).toBeLessThanOrEqual(48);
	});

	it("并排左栏按内容要宽，长 label 不再被封顶截断", () => {
		const session = createSession([
			{
				question: "Pick",
				multiSelect: false,
				options: [{ label: "L".repeat(80), preview: "p" }, { label: "B" }],
			},
		]);
		const lines = plain(
			renderPanel(
				session,
				{ ...layout, width: 120, minSideBySideWidth: 100 },
				style,
			),
		);
		// 左栏 85 列（label 80 + 前缀 5），右侧 2 格呼吸：竖线落在 0 基第 87 列。
		const optionRow = lines.find((line) => line.includes("LLLL")) ?? "";
		expect(optionRow).toContain("L".repeat(80));
		expect(optionRow.indexOf("│")).toBe(87);
	});

	it("并排左栏按整题内容定宽，滚动选项窗口或换高亮都不挪竖线", () => {
		const long = "L".repeat(80);
		const options = [long, "A", "B", "C", "D", "E"].map((label) => ({
			label,
			preview: "line",
		}));
		const render = (session: Session) =>
			plain(renderPanel(session, { ...layout, width: 120, height: 8 }, style));
		const barColumns = (lines: string[]) =>
			lines
				.filter((line) => line.includes("│"))
				.map((line) => line.indexOf("│"));
		const topLines = render(
			createSession([{ question: "Pick", multiSelect: false, options }]),
		);
		const top = barColumns(topLines);
		expect(top.length).toBeGreaterThan(0);
		expect(new Set(top)).toEqual(new Set([87]));
		expect(topLines.some((line) => line.includes("LLLL"))).toBe(true);

		const scrolled = render(
			apply(
				createSession([{ question: "Pick", multiSelect: false, options }]),
				...downs(5),
			),
		);
		expect(scrolled.some((line) => line.includes("LLLL"))).toBe(false);
		expect(barColumns(scrolled)).toEqual(top);
	});

	it("并排时不剥左栏颜色：选中项 accent，reason 保持 dim", () => {
		const session = createSession([
			{
				question: "Pick",
				multiSelect: false,
				options: [
					{ label: "Alpha", reason: "reason alpha", preview: "line one" },
					{ label: "Beta", reason: "reason beta" },
				],
			},
		]);
		const lines = renderPanel(
			session,
			{ ...layout, width: 120, minSideBySideWidth: 100 },
			colored,
		);
		const option = lines.find((line) => line.includes("1. Alpha"));
		expect(option).toContain("\x1b[35m› 1. Alpha");
		const reason = lines.find((line) => line.includes("reason alpha"));
		expect(reason).toContain("\x1b[2m");
		for (const line of lines)
			expect(visibleWidth(line)).toBeLessThanOrEqual(120);
	});

	it("reason 高度充裕时最多折 4 行，多出的用 … 收尾", () => {
		const session = createSession([
			{
				question: "Pick",
				multiSelect: false,
				options: [{ label: "A", reason: "reason ".repeat(40) }, { label: "B" }],
			},
		]);
		const lines = plain(
			renderPanel(session, { ...layout, width: 40, height: 20 }, style),
		);
		const detailLines = lines.filter((line) =>
			line.trimStart().startsWith("reason"),
		);
		expect(detailLines).toHaveLength(4);
		expect(detailLines[3]?.endsWith("…")).toBe(true);
		for (const line of lines)
			expect(visibleWidth(line)).toBeLessThanOrEqual(40);
	});

	it("窄屏把 preview 堆叠在选项下方", () => {
		const session = createSession([
			{
				question: "Pick",
				multiSelect: false,
				options: [
					{ label: "A", preview: "line one\nline two" },
					{ label: "B" },
				],
			},
		]);
		const lines = plain(
			renderPanel(
				session,
				{ ...layout, width: 80, minSideBySideWidth: 100 },
				style,
			),
		);
		expect(lines.some((line) => line.includes("│"))).toBe(false);
		expect(lines.some((line) => line.includes("Preview"))).toBe(false);
		expect(lines).toContain("line two");
	});

	it("超预算先裁 reason，行数不超过高度，提示行留在最后", () => {
		const labels = ["A", "B", "C", "D", "E", "F"];
		const long = question("Pick", labels, {
			options: labels.map((label) => ({ label, reason: `reason of ${label}` })),
		});
		const lines = renderPanel(
			createSession([long]),
			{ ...layout, width: 80, height: 10 },
			style,
		);
		expect(lines.length).toBeLessThanOrEqual(10);
		expect(lines.at(-1)).toContain("esc");
		expect(lines.some((line) => line.includes("reason of"))).toBe(false);
	});

	it("堆叠时先裁 preview，reason 与选项都留着", () => {
		const session = createSession([
			{
				question: "Pick",
				multiSelect: false,
				options: [
					{
						label: "A",
						reason: "reason A",
						preview: "p1\np2\np3\np4\np5\np6",
					},
					{ label: "B" },
				],
			},
		]);
		const lines = renderPanel(
			session,
			{ ...layout, width: 80, height: 12 },
			style,
		);
		expect(lines.some((line) => line.includes("reason A"))).toBe(true);
		expect(lines.some((line) => line.includes("p2"))).toBe(true);
		expect(lines.some((line) => line.includes("p6"))).toBe(false);
	});

	it("并排时两栏各自裁：左栏去 reason，右栏只留预算内的 preview", () => {
		const session = createSession([
			{
				question: "Pick",
				multiSelect: false,
				options: [
					{
						label: "Alpha",
						reason: "reason alpha",
						preview: "p1\np2\np3\np4\np5",
					},
					{ label: "Beta", reason: "reason beta" },
				],
			},
		]);
		const lines = renderPanel(
			session,
			{ ...layout, width: 120, height: 6 },
			style,
		);
		expect(lines.length).toBeLessThanOrEqual(6);
		expect(lines.some((line) => line.includes("1. Alpha"))).toBe(true);
		expect(lines.some((line) => line.includes("reason"))).toBe(false);
		expect(lines.some((line) => line.includes("p1"))).toBe(true);
		expect(lines.some((line) => line.includes("p5"))).toBe(false);
		// 右栏从第 0 行起画，可用行数是题干那 1 行加 body 预算 3 行。
		expect(lines.filter((line) => /│ p\d/.test(line)).length).toBe(4);
	});

	it("并排小高度：题干占的行算进右栏预算，左栏选项不被二次扣减挤掉", () => {
		const session = createSession([
			{
				question: "First line\nsecond line",
				multiSelect: false,
				options: [
					{ label: "A", preview: "p1\np2\np3\np4\np5\np6" },
					{ label: "B" },
				],
			},
		]);
		const lines = plain(
			renderPanel(session, { ...layout, width: 120, height: 8 }, style),
		);
		expect(lines.length).toBeLessThanOrEqual(8);
		expect(lines[1]).toContain("First line");
		expect(lines[2]).toContain("second line");
		// 左栏 body 预算 4 行，题干 2 行不该再扣一次：选项 B 与 Custom 都还在。
		expect(lines.some((line) => line.includes("› 1. A"))).toBe(true);
		expect(lines.some((line) => line.includes("2. B"))).toBe(true);
		expect(lines.some((line) => line.includes("+ Custom…"))).toBe(true);
		// 右栏吃满题干占掉的 2 行加 body 预算 4 行。
		expect(lines.filter((line) => /│ p\d/.test(line))).toHaveLength(6);
	});

	it("并排多行题干的空行只进左栏：右栏预览连续，竖线不断", () => {
		const session = createSession([
			{
				question: "First line\nsecond line",
				multiSelect: false,
				options: [{ label: "A", preview: "p1\np2" }, { label: "B" }],
			},
		]);
		const lines = plain(
			renderPanel(session, { ...layout, width: 120, height: 12 }, style),
		);
		const hintAt = lines.findIndex((line) => line.includes("esc abort"));
		const content = lines.slice(1, hintAt);
		// 提示行上方的呼吸空行是整行空白，验右栏前先剥掉。
		while (content.at(-1) === "") content.pop();
		for (const line of content) expect(line).toContain("│");
		// 题干后的空行只把左栏顶下去一行，右栏那行仍是竖线不是整行空白。
		expect(content[2]).toMatch(/^\s+│$/);
		expect(content[3]).toContain("› 1. A");
		expect(
			content
				.filter((line) => /│ p\d/.test(line))
				.map((line) => line.slice(line.indexOf("│") + 2)),
		).toEqual(["p1", "p2"]);

		// 单栏不回归：空行仍是整行空白，题干与首选项之间隔一行。
		const stacked = plain(
			renderPanel(session, { ...layout, width: 80, height: 12 }, style),
		);
		expect(stacked.slice(1, 5)).toEqual([
			"First line",
			"second line",
			"",
			"› 1. A",
		]);
	});

	it("选项多时收成围绕焦点的窗口，Custom 与 Confirm 留着", () => {
		let session = createSession([
			question("Pick", ["A", "B", "C", "D", "E", "F", "G", "H"], {
				multiSelect: true,
			}),
		]);
		session = apply(session, ...downs(6));
		expect(session.focus).toEqual({ kind: "option", index: 6 });
		const lines = plain(
			renderPanel(session, { ...layout, width: 80, height: 8 }, style),
		);
		expect(
			lines.some(
				(line) => line.includes("7. G") && line.trim().startsWith("›"),
			),
		).toBe(true);
		expect(lines.some((line) => line.includes("1. A"))).toBe(false);
		expect(lines).toContain("       + Custom…");
		expect(lines).toContain("       → Confirm");
	});

	it("note 编辑时输入行不会被裁掉", () => {
		const session = apply(
			createSession([
				{
					question: "Pick",
					multiSelect: false,
					options: ["A", "B", "C", "D", "E", "F"].map((label) => ({
						label,
						reason: `reason of ${label}`,
					})),
				},
			]),
			...downs(5),
			{ kind: "annotate" },
		);
		const lines = plain(
			renderPanel(
				session,
				{ ...layout, width: 80, height: 8, editorLines: () => ["在写"] },
				style,
			),
		);
		expect(lines).toContain("     ↳ 在写");
		expect(lines.some((line) => line.includes("reason of"))).toBe(false);
	});

	it("单题单选的键提示只列真能用的键", () => {
		const lines = renderPanel(
			createSession([question("Q", ["A", "B"])]),
			{ ...layout, width: 80 },
			style,
		);
		expect(lines.at(-1)).toBe(
			"enter pick · e note · ctrl+] collapse · esc abort",
		);
	});

	it("多行题干与首选项之间留一行空行，单行题干不留", () => {
		const wrapped = plain(
			renderPanel(
				createSession([question("First line\nsecond line", ["A", "B"])]),
				{ ...layout, width: 60, height: 20 },
				style,
			),
		);
		expect(wrapped[1]).toBe("First line");
		expect(wrapped[2]).toBe("second line");
		expect(wrapped[3]).toBe("");
		expect(wrapped[4]).toBe("› 1. A");

		const oneLine = plain(
			renderPanel(
				createSession([question("Only one line", ["A", "B"])]),
				{ ...layout, width: 60, height: 20 },
				style,
			),
		);
		expect(oneLine[1]).toBe("Only one line");
		expect(oneLine[2]).toBe("› 1. A");
	});

	it("高度紧张触发裁剪时，题干与提示行上方的空行一起省掉", () => {
		const labels = ["A", "B", "C", "D", "E", "F"];
		const crowded = question("First line\nsecond line", labels, {
			options: labels.map((label) => ({ label, reason: `reason of ${label}` })),
		});
		const lines = plain(
			renderPanel(
				createSession([crowded]),
				{ ...layout, width: 60, height: 8 },
				style,
			),
		);
		expect(lines.slice(1, 3)).toEqual(["First line", "second line"]);
		expect(lines.includes("")).toBe(false);
		expect(lines.at(-1)).toContain("esc abort");
	});

	it("高度有余量时提示行上方隔一行空行", () => {
		const lines = plain(
			renderPanel(
				createSession([question("Q", ["A", "B"])]),
				{ ...layout, width: 60, height: 20 },
				style,
			),
		);
		expect(lines.at(-2)).toBe("");
		expect(lines.at(-1)).toContain("esc abort");
	});

	it("showHints 为 false 时不画提示行，也省掉它上面的空行", () => {
		const session = createSession([question("Q", ["A", "B", "C"])]);
		const shown = renderPanel(session, { ...layout, width: 80 }, style);
		const hidden = renderPanel(
			session,
			{ ...layout, width: 80, showHints: false },
			style,
		);
		expect(shown.at(-1)).toContain("esc");
		expect(hidden.some((line) => line.includes("esc"))).toBe(false);
		expect(hidden.length).toBe(shown.length - 2);
		expect(hidden.at(-1)).toBe("     + Custom…");
	});

	it("collapse 配成 off 时提示不提折叠", () => {
		const lines = renderPanel(
			createSession([question("Q", ["A", "B"])]),
			{ ...layout, width: 80, keys: { ...layout.keys, collapse: undefined } },
			style,
		);
		expect(lines.at(-1)).toBe("enter pick · e note · esc abort");
	});

	it("折叠后只剩一行：已答进度与展开键", () => {
		const session = apply(
			createSession([
				question("First", ["A", "B"]),
				question("Second", ["C", "D"]),
			]),
			{ kind: "confirm" },
			{ kind: "toggleCollapse" },
		);
		const lines = renderPanel(session, { ...layout, width: 80 }, colored);
		expect(lines).toHaveLength(1);
		expect(stripTerminalSequences(lines[0] ?? "")).toBe(
			"Ask collapsed (1/2) · ctrl+] expand",
		);
		expect(lines[0]).toContain("\x1b[2m");
	});

	it("折叠再展开，题目、答案与草稿原样回来", () => {
		let session = apply(
			createSession([question("First", ["A", "B"], { tabLabel: "One" })]),
			{ kind: "annotate" },
			{ kind: "cancelNote", text: "草稿" },
		);
		const before = renderPanel(session, { ...layout, width: 80 }, style);
		session = apply(session, { kind: "toggleCollapse" });
		expect(renderPanel(session, { ...layout, width: 80 }, style)).toHaveLength(
			1,
		);
		session = apply(session, { kind: "toggleCollapse" });
		expect(renderPanel(session, { ...layout, width: 80 }, style)).toEqual(
			before,
		);
	});

	it("多题单选的键提示补上切题与提前提交", () => {
		const lines = renderPanel(
			createSession([
				question("First", ["A", "B"]),
				question("Second", ["C", "D"]),
			]),
			{ ...layout, width: 80 },
			style,
		);
		expect(lines.at(-1)).toBe(
			"enter pick · e note · tab next · ctrl+enter submit · ctrl+] collapse · esc abort",
		);
	});

	it("多选题的提示是 enter toggle 加 e note，单题省略 tab next", () => {
		const one = renderPanel(
			createSession([question("Q", ["A", "B"], { multiSelect: true })]),
			{ ...layout, width: 80 },
			style,
		);
		expect(one.at(-1)).toBe(
			"enter toggle · e note · ctrl+enter submit · ctrl+] collapse · esc abort",
		);

		const two = renderPanel(
			createSession([
				question("First", ["A", "B"], { multiSelect: true }),
				question("Second", ["C", "D"]),
			]),
			{ ...layout, width: 120 },
			style,
		);
		expect(two.at(-1)).toBe(
			"enter toggle · e note · tab next · ctrl+enter submit · ctrl+] collapse · esc abort",
		);
	});

	it("键提示随 list / note / custom 换", () => {
		const note = renderPanel(
			apply(createSession([question("Q", ["A", "B"])]), { kind: "annotate" }),
			{ ...layout, width: 80 },
			style,
		);
		expect(note.at(-1)).toBe("enter save · esc back");

		const custom = renderPanel(
			apply(createSession([question("Q", ["A", "B"])]), ...downs(2), {
				kind: "confirm",
			}),
			{ ...layout, width: 80 },
			style,
		);
		expect(custom.at(-1)).toBe("enter save · shift+enter newline · esc back");
	});

	it("超宽文本截断出 …", () => {
		const session = createSession([
			question("Q".repeat(80), ["L".repeat(80), "B"]),
		]);
		const lines = renderPanel(session, { ...layout, width: 40 }, style);
		expect(lines.some((line) => line.includes("…"))).toBe(true);
		for (const line of lines)
			expect(visibleWidth(line)).toBeLessThanOrEqual(40);
	});

	it("AC4：宽度 80/100/120 × 高度 6/20/40 都守宽度、行数与单行约束", () => {
		const session = apply(
			createSession([
				question("First", ["A", "B"]),
				{
					question: "Second\nwith a newline",
					multiSelect: true,
					options: Array.from({ length: 6 }, (_, index) => ({
						label: `选项 ${index + 1} ${"长".repeat(20)}`,
						reason: index === 0 ? "reason\nline" : undefined,
						preview: index === 0 ? "preview\nline\nmore" : undefined,
					})),
				},
			]),
			{ kind: "nextQuestion" },
		);
		for (const width of [80, 100, 120]) {
			for (const height of [6, 20, 40]) {
				const lines = renderPanel(session, { ...layout, width, height }, style);
				expect(lines.length).toBeLessThanOrEqual(height);
				expect(lines.at(-1)).toContain("esc");
				for (const line of lines) {
					expect(line).not.toContain("\n");
					expect(visibleWidth(line)).toBeLessThanOrEqual(width);
				}
			}
		}
	});

	it("窄宽度下任何行都不超宽（含 8 列）", () => {
		const session = createSession([
			{
				question: "Pick",
				multiSelect: false,
				options: [
					{ label: "A", reason: "reason", preview: "hello world\nsecond" },
					{ label: "B" },
				],
			},
		]);
		for (const width of [1, 2, 5, 8, 12, 13, 40]) {
			for (const minSideBySideWidth of [0, 100]) {
				for (const line of renderPanel(
					session,
					{ ...layout, width, height: 20, minSideBySideWidth },
					style,
				)) {
					expect(visibleWidth(line)).toBeLessThanOrEqual(width);
				}
			}
		}
	});

	it("custom 编辑先给标题留一行，其余预算交给输入区", () => {
		const session = apply(
			createSession([question("Q", ["A", "B"])]),
			...downs(2),
			{ kind: "confirm" },
		);
		const editorLines = Array.from(
			{ length: 8 },
			(_, index) => `line ${index + 1}`,
		);
		const lines = renderPanel(
			session,
			{
				...layout,
				width: 80,
				height: 8,
				editorLines: (_width, maxLines) => editorLines.slice(-maxLines),
			},
			style,
		);
		expect(lines.length).toBeLessThanOrEqual(8);
		expect(lines.at(-1)).toContain("esc back");
		expect(lines).toContain("›    + Custom");
		expect(lines).toContain("▎ line 8");
		expect(lines).not.toContain("▎ line 1");
	});

	it("每行都不超过终端宽度", () => {
		const session = createSession([
			question("很长的题干".repeat(20), ["选项一".repeat(20), "B"], {
				options: [
					{ label: "选项一".repeat(20), preview: "预览".repeat(60) },
					{ label: "B" },
				],
			}),
		]);
		for (const width of [40, 80, 120]) {
			for (const line of renderPanel(
				session,
				{ ...layout, width, height: 40 },
				style,
			)) {
				expect(visibleWidth(line)).toBeLessThanOrEqual(width);
			}
		}
	});
});

describe("聊天记录", () => {
	it("调用行用 tabLabel，缺省取 question 首行", () => {
		expect(
			callLabels([
				{ question: "Which one?", tabLabel: "风格", options: [] },
				{ question: "细节？\n第二行", options: [] },
			]),
		).toBe("风格 · 细节？");
	});

	it("结果每题一行，custom 与 note 跟着答案走", () => {
		const questions = [
			{ question: "First", tabLabel: "One", options: [{ label: "A" }] },
			{ question: "Second", options: [{ label: "B" }] },
		];
		const lines = resultLines(
			{
				aborted: false,
				answers: [
					{
						index: 0,
						question: "First",
						selected: [0],
						note: "理由",
					},
					{
						index: 1,
						question: "Second",
						selected: [],
						custom: "自由文本",
					},
				],
			},
			questions,
		);
		expect(lines).toEqual([
			{ text: "✓ One: A (note: 理由)", kind: "answer" },
			{ text: "✓ Second: custom: 自由文本", kind: "answer" },
		]);
	});

	it("多选的 note 跟在各自选项名后", () => {
		const lines = resultLines(
			{
				aborted: false,
				answers: [
					{
						index: 0,
						question: "Many",
						selected: [0, 2],
						notes: { "0": "A 的理由", "2": "C 的理由" },
					},
				],
			},
			[
				{
					question: "Many",
					options: [{ label: "A" }, { label: "B" }, { label: "C" }],
				},
			],
		);
		expect(lines).toEqual([
			{
				text: "✓ Many: A (note: A 的理由) · C (note: C 的理由)",
				kind: "answer",
			},
		]);
	});

	it("展开态给出完整题干、选中项与 note，跳过项也带题干", () => {
		const questions = [
			{
				tabLabel: "One",
				question: "First\nsecond line",
				options: [{ label: "A" }, { label: "B" }],
			},
			{ question: "Second", options: [{ label: "C" }] },
		];
		const lines = expandedLines(
			{
				aborted: false,
				answers: [
					{
						index: 0,
						question: "First\nsecond line",
						selected: [0, 1],
						notes: { "0": "理由 A" },
					},
				],
				skipped: [1],
			},
			questions,
		);
		expect(lines).toEqual([
			{
				text: [
					"✓ One",
					"  First",
					"  second line",
					"  - A (note: 理由 A)",
					"  - B",
				].join("\n"),
				kind: "answer",
			},
			{ text: "Second: skipped", kind: "skipped" },
		]);
	});

	it("展开态带上 custom，中止仍只有一行", () => {
		const lines = expandedLines(
			{
				aborted: false,
				answers: [
					{ index: 0, question: "Q", selected: [], custom: "自由文本" },
				],
			},
			[{ tabLabel: "Q", question: "问题", options: [{ label: "A" }] }],
		);
		expect(lines).toEqual([
			{
				text: ["✓ Q", "  问题", "  custom: 自由文本"].join("\n"),
				kind: "answer",
			},
		]);
		expect(expandedLines({ aborted: true, answers: [] }, [])).toEqual([
			{ text: "✗ aborted", kind: "aborted" },
		]);
	});

	it("跳过的题 dim 标 skipped，中止只有一行", () => {
		expect(
			resultLines({ aborted: false, answers: [], skipped: [0] }, [
				{ question: "First", tabLabel: "One", options: [] },
			]),
		).toEqual([{ text: "One: skipped", kind: "skipped" }]);
		expect(resultLines({ aborted: true, answers: [] }, [])).toEqual([
			{ text: "✗ aborted", kind: "aborted" },
		]);
	});
});

describe("summarize", () => {
	it("写出题号、标签、custom 与 note", () => {
		const questions = [
			question("Pick one", ["A", "B"]),
			question("Many", ["C", "D"], { multiSelect: true }),
		];
		let session = createSession(questions);
		session = apply(
			session,
			{ kind: "down" },
			{ kind: "annotate" },
			{ kind: "commitNote", text: "选 B" },
			{ kind: "annotate" },
			{ kind: "commitNote", text: "C 的理由" },
			...downs(2),
			{ kind: "confirm" },
			{ kind: "commitCustom", text: "再加一条" },
		);
		const phase = session.phase;
		if (phase.kind !== "done") throw new Error("expected done");
		const text = summarize(phase.outcome, questions);
		expect(text).toContain("1. Pick one => B (note: 选 B)");
		expect(text).toContain("2. Many => C (note: C 的理由) | custom: 再加一条");
	});

	it("提前提交写出 skipped 题号", () => {
		const questions = [
			question("First", ["A", "B"]),
			question("Second", ["C", "D"]),
		];
		const session = apply(
			createSession(questions),
			{ kind: "confirm" },
			{ kind: "submitEarly" },
		);
		const phase = session.phase;
		if (phase.kind !== "done") throw new Error("expected done");
		expect(summarize(phase.outcome, questions)).toContain(
			"Skipped questions: 2.",
		);
	});

	it("中止时说明不要重问", () => {
		const session = apply(createSession([question("Q", ["A", "B"])]), {
			kind: "escape",
		});
		const phase = session.phase;
		if (phase.kind !== "done") throw new Error("expected done");
		expect(summarize(phase.outcome, [question("Q", ["A", "B"])])).toMatch(
			/aborted.*Do not repeat/,
		);
	});
});
