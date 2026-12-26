import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import { headings, indexBlock, releaseHistory } from "./doc-contracts.mjs";

const read = (path) => readFileSync(path, "utf8");
const manifest = (dir) => JSON.parse(read(`${dir}/package.json`));
const languages = ["README.md", "README.zh-CN.md"];

function checkHistory(path, version, trim) {
	const text = read(path);
	const { count, keep, cut } = releaseHistory(text, version);
	if (cut === undefined) return;
	if (!trim) throw new Error(`${count} releases, keep ${keep}; run pnpm changelog:trim`);
	// A trim is explicit and may only remove a suffix already preserved in Git.
	const prior = execFileSync("git", ["show", `HEAD:${path}`], { encoding: "utf8" });
	if (!prior.replaceAll("\r\n", "\n").endsWith(text.slice(cut).replaceAll("\r\n", "\n")))
		throw new Error("uncommitted release history; refusing to trim");
	const prefix = text.slice(0, cut).trimEnd();
	const eol = text.startsWith("\r\n", prefix.length) ? "\r\n" : "\n";
	truncateSync(path, Buffer.byteLength(prefix + eol));
	console.log(`${path}: trimmed ${count - keep} old releases`);
}

function update(path, text, block, sync) {
	const next = indexBlock(text, block);
	if (text === next) return;
	if (!sync) throw new Error("stale index; run pnpm docs:sync");
	writeFileSync(path, next);
	console.log(`${path}: updated index`);
}

function packageIndex(path, pkg, lang, rows, sync) {
	const file = `${path}/${lang}`;
	const text = read(file);
	const zh = lang !== languages[0];
	const [title, summary] = text.split(/\r?\n\r?\n/);
	if (title !== `# ${pkg.name}` || !summary || /[\n|]/.test(summary))
		throw new Error("expected the package name and a one-line summary");
	const extension = pkg.pi?.extensions?.[0];
	const install = extension ? `pi install npm:${pkg.name}` : `npm i -g ${pkg.name}`;
	if (!text.includes(install)) throw new Error(`missing install command: ${install}`);
	const entry = extension?.replace(/^\.\//, "") ?? pkg.scripts.build?.match(/\besbuild\s+(src\/\S+\.ts)\b/)?.[1];
	if (!entry || !existsSync(`${path}/${entry}`)) throw new Error("missing source entry");
	const source = `[${entry}](${entry})`;
	const cases = pkg.scripts["test:e2e"] ? " · [E2E](test/e2e/)" : "";
	const links = headings(text)
		.filter(({level, title}) => level === 2 && !/^(Credits|License|致谢|许可证)$/.test(title))
		.map(({title, id}) => `[${title}](#${id})`);
	const nav = [
		links.join(" · "),
		"",
		`${zh ? "源码" : "Source"}: ${source} · [${zh ? "测试" : "Tests"}](test/)${cases} · \`pnpm -C ${path} check\``,
	].join("\n");
	rows.push(`| [${pkg.name}](${file}) | ${extension ? "Pi" : "CLI"} | ${summary} | [${entry}](${path}/${entry}) |`);
	update(file, text, nav, sync);
}

export function checkPackages(failures, mode) {
	if (mode && !["--sync", "--trim"].includes(mode)) throw new Error(`unknown option: ${mode}`);
	const indexes = new Map(languages.map(lang => [lang, []]));
	function check(path, validate) {
		try { validate(); }
		catch (error) { failures.push(`${path}: ${error.message}`); }
	}

	for (const dir of readdirSync("packages").sort()) {
		const path = `packages/${dir}`;
		if (!existsSync(`${path}/package.json`)) continue;
		const pkg = manifest(path);
		if (pkg.name !== dir || !pkg.scripts.check) failures.push(`${path}: check package name and check script`);
		const history = `${path}/CHANGELOG.md`;
		check(history, () => checkHistory(history, pkg.version, mode === "--trim"));
		for (const [lang, rows] of indexes)
			check(`${path}/${lang}`, () => packageIndex(path, pkg, lang, rows, mode === "--sync"));
	}

	if (failures.length && mode === "--sync") return;
	for (const [lang, rows] of indexes) {
		const header = lang === languages[0] ? "| Package | Host | Task | Entry |" : "| 包 | 运行方式 | 任务 | 入口 |";
		check(lang, () => update(lang, read(lang), [header, "|---|---|---|---|", ...rows].join("\n"), mode === "--sync"));
	}
}
