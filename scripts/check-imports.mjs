/** 每个包只声明跨模块依赖和特殊出口，源码布局和检查规则由仓库统一维护。 */

import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { pathToFileURL } from "node:url";

const config = await import(
	pathToFileURL(join(process.cwd(), "scripts", "import-graph.mjs")).href
);

const SOURCE = "src";
const SKIP_DIRS = new Set(["node_modules", "test", "scripts", "docs", "assets"]);

function walk(directory, files = []) {
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
		const path = join(directory, entry.name);
		if (entry.isDirectory()) {
			walk(path, files);
		} else if (entry.name.endsWith(".ts")) {
			files.push(relative(".", path).replaceAll("\\", "/"));
		}
	}
	return files;
}

function moduleOf(path) {
	const [, name, child] = path.split("/");
	if (child) return name;
	return name === "index.ts" ? "." : name.replace(/\.ts$/, "");
}

/** 静态 import、`export ... from`、动态 import() 都算依赖；typeOnlyIn 要求显式 import type 或 export type。 */
function specifiers(source) {
	const found = [];
	for (const [, typeOnly, spec] of source.matchAll(
		/^\s*import\s+(type\s+)?(?:[\w*{}\s,$]+from\s+)?["']([^"']+)["']/gm,
	)) {
		found.push({ typeOnly: typeOnly !== undefined, spec });
	}
	for (const [, typeOnly, spec] of source.matchAll(
		/^\s*export\s+(type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+["']([^"']+)["']/gm,
	)) {
		found.push({ typeOnly: typeOnly !== undefined, spec });
	}
	for (const [, spec] of source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) {
		found.push({ typeOnly: false, spec });
	}
	return found;
}

const failures = [];
const files = walk(SOURCE).sort();

for (const file of files) {
	const from = moduleOf(file);
	const matchesFile = (entry) => entry.endsWith("/") ? file.startsWith(entry) : file === entry;
	if (!Object.hasOwn(config.edges, from)) {
		failures.push(`${file}: 模块未在 scripts/import-graph.mjs 的 edges 登记`);
		continue;
	}
	for (const { typeOnly, spec } of specifiers(readFileSync(file, "utf-8"))) {
		// 类型限制也按目标文件判断，不能靠多写一层 ../ 绕过。
		const local = spec.startsWith(".");
		const target = local ? posix.join(posix.dirname(file), spec) : spec;
		for (const rule of config.singleImport) {
			if (!rule.specifier.test(target)) continue;
			const allowed =
				rule.only === undefined ||
				rule.only.some(matchesFile);
			if (!allowed) {
				failures.push(`${file}: ${spec} is only allowed in ${rule.only.join(", ")}`);
			} else if (!typeOnly && rule.typeOnlyIn?.some(matchesFile)) {
				failures.push(`${file}: ${spec} must be import type`);
			}
		}
		if (!local) continue;
		if (!target.startsWith(`${SOURCE}/`)) {
			failures.push(`${file}: ${spec} leaves ${SOURCE}/`);
			continue;
		}
		const to = moduleOf(target);
		if (to === from) continue;
		if (!config.edges[from].includes(to)) {
			failures.push(`${file}: depends on ${to}/ (not allowed from ${from}/)`);
			continue;
		}
		const entry = `${SOURCE}/${to}/index.ts`;
		if (target !== entry) failures.push(`${file}: import ${spec} via ${entry}`);
	}
}

if (failures.length > 0) {
	console.error("Import graph violates scripts/import-graph.mjs:");
	for (const failure of failures) console.error(`  ${failure}`);
	process.exit(1);
}
console.log(`ok: ${files.length} files`);
