import { describe, expect, it } from "vitest";
import type { ArchivedPage } from "../../src/cold-page/index.ts";
import {
	formatPath,
	PAGE_POINTER_LIMIT,
	renderPages,
	renderReference,
} from "../../src/compaction/pointer.ts";

const TEMPLATE = "When checking {topic}, read {path}";
const DIRECTORY = "C:/agent/pi-download-more-ram/pages/s1";

function page(id: string, kind: ArchivedPage["kind"] = "turn"): ArchivedPage {
	return {
		path: `${DIRECTORY}/${kind}-${id}.md`,
		kind,
		topic: `topic ${id}`,
		entryIds: [id],
		tokens: 100,
	};
}

describe("formatPath", () => {
	it("normalizes Windows backslashes to forward slashes and wraps in backticks", () => {
		const win =
			"C:\\Users\\Charles Liu\\.pi\\agent\\pi-download-more-ram\\pages\\s1\\turn-e0.md";

		expect(formatPath(win)).toBe(
			"`C:/Users/Charles Liu/.pi/agent/pi-download-more-ram/pages/s1/turn-e0.md`",
		);
	});
});

describe("renderReference", () => {
	it("fills both placeholders with forward-slash backticked path", () => {
		expect(renderReference(TEMPLATE, "auth", "C:/pages/a.md")).toBe(
			"When checking auth, read `C:/pages/a.md`",
		);
	});

	it("preserves Windows paths with \\.pi and special $& / $1 sequences without expansion", () => {
		const winPath =
			"C:\\Users\\Charles Liu\\.pi\\agent\\$&\\$1\\turn-e0-abcdef.md";

		expect(renderReference(TEMPLATE, "fix $& and $1 {path}", winPath)).toBe(
			"When checking fix $& and $1 {path}, read `C:/Users/Charles Liu/.pi/agent/$&/$1/turn-e0-abcdef.md`",
		);
	});
});

describe("renderPages", () => {
	it("prints the directory once and one pointer per turn", () => {
		const lines = renderPages([page("t1"), page("t2")], DIRECTORY, TEMPLATE);

		expect(lines).toEqual([
			"## Pages",
			`Pages directory: \`${DIRECTORY}\``,
			`When checking topic t1, read \`${DIRECTORY}/turn-t1.md\``,
			`When checking topic t2, read \`${DIRECTORY}/turn-t2.md\``,
		]);
	});

	it("keeps entry pages out of the pointer list", () => {
		const lines = renderPages(
			[page("t1"), page("e1", "entry")],
			DIRECTORY,
			TEMPLATE,
		);

		expect(lines).toEqual([
			"## Pages",
			`Pages directory: \`${DIRECTORY}\``,
			`When checking topic t1, read \`${DIRECTORY}/turn-t1.md\``,
		]);
	});

	it("caps the pointer list and sums the rest", () => {
		const pages = Array.from({ length: PAGE_POINTER_LIMIT + 3 }, (_v, i) =>
			page(`t${i}`),
		);
		const lines = renderPages(pages, DIRECTORY, TEMPLATE);

		expect(
			lines.filter((line) => line.startsWith("When checking")),
		).toHaveLength(PAGE_POINTER_LIMIT);
		expect(lines.at(-1)).toBe(`3 more pages in \`${DIRECTORY}\``);
	});

	it("says one more page for a single overflow", () => {
		const pages = Array.from({ length: PAGE_POINTER_LIMIT + 1 }, (_v, i) =>
			page(`t${i}`),
		);

		expect(renderPages(pages, DIRECTORY, TEMPLATE).at(-1)).toBe(
			`1 more page in \`${DIRECTORY}\``,
		);
	});

	it("prints only the directory when nothing was archived", () => {
		expect(renderPages([], DIRECTORY, TEMPLATE)).toEqual([
			"## Pages",
			`Pages directory: \`${DIRECTORY}\``,
		]);
	});

	it("follows a configured template with Windows backslash paths", () => {
		const winDir = "C:\\Users\\Charles Liu\\.pi\\agent\\pages\\s1";
		const winTurn: ArchivedPage = {
			path: `${winDir}\\turn-t1.md`,
			kind: "turn",
			topic: "topic t1",
			entryIds: ["t1"],
			tokens: 100,
		};
		const lines = renderPages(
			[winTurn],
			winDir,
			"To revisit {topic}, open {path}",
		);

		expect(lines).toEqual([
			"## Pages",
			"Pages directory: `C:/Users/Charles Liu/.pi/agent/pages/s1`",
			"To revisit topic t1, open `C:/Users/Charles Liu/.pi/agent/pages/s1/turn-t1.md`",
		]);
	});
});
