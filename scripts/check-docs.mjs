/**
 * 文档闸：链接、模块页索引、跨文档复述。只查「写给智能体看的」文档；
 * audit / research / todos / decisions 是历史记录，不随代码演进回填。
 *
 * 规则改了先改本文件，再改文档；CI 与 pre-commit 跑同一支。
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = process.cwd();
const SKIP = new Set(["node_modules", "_repos", ".git", ".tmp", "dist"]);
const HISTORICAL = /[\\/]docs[\\/](audit|research|todos|decisions)[\\/]/;
const NORMATIVE =
	/(ARCHITECTURE|GLOSSARY)\.md$|[\\/]docs[\\/]modules[\\/]|[\\/]docs[\\/]specs[\\/]|[\\/]rules[\\/]AGENTS\.md$|[\\/]skills[\\/].*[\\/]SKILL\.md$/;
/** 只有当前架构文档承诺的路径必须存在；spec 记录的是当时契约。 */
const PATH_CHECKED =
	/(ARCHITECTURE|GLOSSARY)\.md$|[\\/]docs[\\/]modules[\\/]|[\\/]rules[\\/]AGENTS\.md$|[\\/]skills[\\/].*[\\/]SKILL\.md$/;
const PATH_TOKEN = /^(src|test|scripts|docs|browser-extension|plugins)\//;
const PARAGRAPH_MIN = 120;

const files = [];
function walk(dir) {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (SKIP.has(entry.name)) continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) walk(path);
		else if (entry.name.endsWith(".md")) files.push(path);
	}
}
walk(ROOT);

const posix = (path) => path.replaceAll("\\", "/");
const rel = (path) => posix(relative(ROOT, path));
const failures = [];
const paragraphs = new Map();

function packageRoot(file) {
	const marker = posix(file).lastIndexOf("/docs/");
	if (marker !== -1) return file.slice(0, marker);
	return dirname(file);
}

for (const file of files) {
	const name = rel(file);
	if (!NORMATIVE.test(name) || HISTORICAL.test(name)) continue;
	const text = readFileSync(file, "utf8").replaceAll("\r\n", "\n");

	for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
		const target = (match[1] ?? "").trim().replace(/^<|>$/g, "").split("#")[0];
		if (target === "" || /^(https?:|mailto:|#)/.test(target)) continue;
		const path = resolve(dirname(file), decodeURIComponent(target));
		if (!existsSync(path)) failures.push(`${name}: broken link -> ${target}`);
	}

	if (PATH_CHECKED.test(name)) for (const match of text.matchAll(/`([^`\n]+)`/g)) {
		for (const raw of (match[1] ?? "").split(/[ ,，、]+/)) {
			const token = raw.replace(/[()（）:：]$/g, "");
			if (!PATH_TOKEN.test(token)) continue;
			if (token.includes("<") || token.includes("*") || token.includes("{")) continue;
			if (token.endsWith("/") || /:\d+$/.test(token)) continue;
			const local = resolve(packageRoot(file), token);
			const repo = resolve(ROOT, token);
			if (!existsSync(local) && !existsSync(repo))
				failures.push(`${name}: missing path -> ${token}`);
		}
	}

	for (const paragraph of text.split(/\n\s*\n/)) {
		const normalized = paragraph.replace(/\s+/g, " ").trim();
		if (normalized.length < PARAGRAPH_MIN) continue;
		if (!paragraphs.has(normalized)) paragraphs.set(normalized, []);
		paragraphs.get(normalized).push(name);
	}
}

for (const file of files) {
	if (!file.endsWith("ARCHITECTURE.md")) continue;
	const modules = join(dirname(file), "modules");
	if (!existsSync(modules)) continue;
	const text = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
	for (const page of readdirSync(modules)) {
		if (!page.endsWith(".md")) continue;
		if (!text.includes(page)) failures.push(`${rel(file)}: module page not linked -> ${page}`);
	}
}

for (const [paragraph, sources] of paragraphs) {
	if (sources.length < 2) continue;
	failures.push(`duplicated paragraph in ${sources.join(", ")}: ${paragraph.slice(0, 80)}...`);
}

if (failures.length > 0) {
	console.error("docs violate their own ownership rules:");
	for (const failure of failures) console.error(`  ${failure}`);
	process.exit(1);
}
console.log(`ok: ${files.length} docs`);
