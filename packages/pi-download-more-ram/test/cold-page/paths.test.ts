import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cacheFile, pageFiles, sessionKey } from "../../src/cold-page/paths.ts";

const PAGES = join("/agent", "pi-download-more-ram", "pages");

describe("sessionKey", () => {
	it("replaces every character outside the whitelist with an underscore", () => {
		expect(sessionKey("sess/ion with space")).toBe("sess_ion_with_space");
	});

	it("keeps an already safe id unchanged", () => {
		expect(sessionKey("2026-01-02T03.04.05Z_abc")).toBe(
			"2026-01-02T03.04.05Z_abc",
		);
	});

	it("falls back to default for an empty id", () => {
		expect(sessionKey("")).toBe("default");
	});

	it("never yields a segment that walks up a level", () => {
		expect(sessionKey(".")).toBe("default");
		expect(sessionKey("..")).toBe("default");
		expect(sessionKey("../../escape")).toBe(".._.._escape");
	});
});

describe("pageFiles", () => {
	it("puts the original and its prewarm cache under pages/<sessionKey>/", () => {
		const files = pageFiles(
			"/agent",
			"sess/1",
			"turn",
			"e-1",
			"0123456789abcdef",
		);

		expect(files.directory).toBe(join(PAGES, "sess_1"));
		expect(files.page).toBe(
			join(PAGES, "sess_1", "turn-e-1-0123456789abcdef.md"),
		);
		expect(files.summary).toBe(
			join(PAGES, "sess_1", "turn-e-1-0123456789abcdef.summary.json"),
		);
	});

	it("prefixes the file with turn or entry so one entry id cannot mean two things", () => {
		const turn = pageFiles("/agent", "sess", "turn", "e-1", "fp");
		const entry = pageFiles("/agent", "sess", "entry", "e-1", "fp");

		expect(turn.page).toBe(join(PAGES, "sess", "turn-e-1-fp.md"));
		expect(entry.page).toBe(join(PAGES, "sess", "entry-e-1-fp.md"));
	});

	it("builds summary-only cache paths for chunk, reduce and tool without .md files", () => {
		const chunk = cacheFile("/agent", "sess", "chunk", "e-1", "fp1");
		const reduce = cacheFile("/agent", "sess", "reduce", "root", "fp2");
		const tool = cacheFile("/agent", "sess", "tool", "e-9", "fp3");

		expect(chunk.path).toBe(join(PAGES, "sess", "chunk-e-1-fp1.summary.json"));
		expect(reduce.path).toBe(
			join(PAGES, "sess", "reduce-root-fp2.summary.json"),
		);
		expect(tool.path).toBe(join(PAGES, "sess", "tool-e-9-fp3.summary.json"));
	});

	it("keeps a session id full of separators inside pages/", () => {
		expect(pageFiles("/agent", "../../escape", "turn", "e-1", "fp").page).toBe(
			join(PAGES, ".._.._escape", "turn-e-1-fp.md"),
		);
	});

	it("keeps a hostile entry id inside pages/", () => {
		expect(
			pageFiles("/agent", "sess", "entry", "../../etc/passwd", "fp").page,
		).toBe(join(PAGES, "sess", "entry-.._.._etc_passwd-fp.md"));
	});

	it("truncates a long entry id to 64 characters and keeps the fingerprint", () => {
		const files = pageFiles(
			"/agent",
			"sess",
			"turn",
			"x".repeat(300),
			"0123456789abcdef",
		);

		expect(files.page).toBe(
			join(PAGES, "sess", `turn-${"x".repeat(64)}-0123456789abcdef.md`),
		);
	});

	it("truncates a long session id to 64 characters", () => {
		expect(
			pageFiles("/agent", "y".repeat(300), "turn", "e-1", "fp").directory,
		).toBe(join(PAGES, "y".repeat(64)));
	});

	it("keeps two long entry ids apart through their fingerprints", () => {
		const long = "z".repeat(300);
		const first = pageFiles("/agent", "sess", "turn", long, "aaaaaaaaaaaaaaaa");
		const second = pageFiles(
			"/agent",
			"sess",
			"turn",
			long,
			"bbbbbbbbbbbbbbbb",
		);

		expect(first.page).not.toBe(second.page);
	});

	it("falls back for an entry id that is nothing but dots", () => {
		expect(pageFiles("/agent", "sess", "entry", "..", "fp").page).toBe(
			join(PAGES, "sess", "entry-entry-fp.md"),
		);
	});
});
