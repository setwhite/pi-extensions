import assert from "node:assert/strict";
import test from "node:test";
import { headings, indexBlock, releaseHistory } from "./doc-contracts.mjs";

test("keep unreleased notes and the latest three numeric releases", () => {
	const current = "## 未发布\n\n- pending\n\n## 1.10.0 — 2026-01-10\n\n## 1.9.0 — 2026-01-09\n\n## 1.8.0 — 2026-01-08\n\n";
	const full = current + "## 1.7.0 — 2026-01-07\n";
	assert.equal(releaseHistory(current, "1.10.0").cut, undefined);
	assert.equal(full.slice(0, releaseHistory(full, "1.10.0").cut), current);
	for (const change of ["1.10.0", "1.11.0", "unrecognized"])
		assert.throws(() => releaseHistory(full.replace("1.9.0", change), "1.10.0"));
	assert.throws(() => releaseHistory(full, "1.11.0"), /package.json/);
	assert.throws(() => releaseHistory(full.replace("01-09", "02-31"), "1.10.0"), /date/);
});

test("anchors ignore example headings and handle repeated and Chinese titles", () => {
	const doc = "# 使用\n```sh\n# Example\n```\n## Live tests\n## Live tests\n";
	assert.deepEqual(headings(doc).map(h => h.id), ["使用", "live-tests", "live-tests-1"]);
});

test("sync replaces only the marked section and rejects ambiguous boundaries", () => {
	const source = "a\n<!-- generated:docs -->\nold\n<!-- /generated:docs -->\nb";
	const next = indexBlock(source, "new");
	assert.equal(next, source.replace("old", "new"));
	assert.equal(indexBlock(next, "new"), next);
	const crlf = source.replaceAll("\n", "\r\n");
	assert.equal(indexBlock(crlf, "one\ntwo"), crlf.replace("old", "one\r\ntwo"));
	assert.throws(() => indexBlock(source + source, "new"));
	assert.throws(() => indexBlock("missing", "new"));
});
