import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("module boundaries apply to imports, re-exports and literal lazy imports", (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pi-imports-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const put = (file, text) => {
		mkdirSync(dirname(join(cwd, file)), { recursive: true });
		writeFileSync(join(cwd, file), text);
	};
	const run = () => spawnSync(process.execPath, [
		fileURLToPath(new URL("./check-imports.mjs", import.meta.url)),
	], { cwd, encoding: "utf8" });
	put("scripts/import-graph.mjs", 'export const edges = {app: ["store"], store: []}; export const singleImport = [];');
	put("src/store/internal.ts", "export const key = 1;");
	put("src/store/index.ts", 'export { key } from "./internal.ts";');
	put("src/app/index.ts", 'import { key } from "../store/index.ts";');
	const valid = run();
	assert.equal(valid.status, 0, valid.stderr);

	for (const invalid of [
		'import { key } from "../store/internal.ts";',
		'export { key } from "../store/internal.ts";',
		'const load = () => import("../store/nested/index.ts");',
		'import "../store/../store/internal.ts";',
	]) {
		put("src/app/index.ts", invalid);
		const failure = run();
		assert.equal(failure.status, 1, invalid);
		assert.match(failure.stderr, /src\/store\/index\.ts/);
	}
	put("src/app/index.ts", 'import "../store/index.ts";');
	put("src/store/index.ts", 'export * from "../app/index.ts";');
	assert.match(run().stderr, /not allowed from store/);
	put("src/store/index.ts", 'export { key } from "./internal.ts";');
	put("scripts/import-graph.mjs", `
		export const edges = { app: ["store"], store: [] };
		export const singleImport = [{ specifier: /^src[/]store[/]/, typeOnlyIn: ["src/app/"] }];
	`);
	put("src/app/feature/load.ts", 'import type { Key } from "../../store/index.ts";');
	put("src/app/index.ts", 'export type { Key } from "../store/index.ts";');
	assert.equal(run().status, 0);
	put("src/app/feature/load.ts", 'import { key } from "../../store/index.ts";');
	assert.match(run().stderr, /must be import type/);
	put("src/app/feature/load.ts", 'import { key } from "../../../external.ts";');
	assert.match(run().stderr, /leaves src/);
	put("src/extra/index.ts", "");
	assert.match(run().stderr, /src\/extra\/index\.ts/);
});
