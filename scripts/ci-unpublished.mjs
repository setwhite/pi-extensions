/** 列出当前版本还不在 npm 上的包（packages/ 下的目录名），供发布流程只为它们开任务。 */
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";

/** 404 才算没有；其他错误要报出来，不能当成没发布。 */
async function exists(path) {
	const response = await fetch(`https://registry.npmjs.org/${path}`, {
		signal: AbortSignal.timeout(30_000),
	});
	await response.body?.cancel();
	if (response.ok) return true;
	if (response.status === 404) return false;
	throw new Error(`npm registry ${path}: HTTP ${response.status}`);
}

async function needsPublish(dir) {
	const file = `packages/${dir}/package.json`;
	if (!existsSync(file)) return false;
	const { name, version, private: hidden } = JSON.parse(readFileSync(file, "utf8"));
	if (hidden || (await exists(`${name}/${version}`))) return false;
	if (await exists(name)) {
		console.log(`${name}@${version} 待发布`);
		return true;
	}
	console.log(`::warning::${name} 还不在 npm 上，首次发布要手动 npm publish，再加 Trusted Publisher`);
	return false;
}

const dirs = readdirSync("packages");
const needed = await Promise.all(dirs.map(needsPublish));
const packages = JSON.stringify(dirs.filter((_, index) => needed[index]));
console.log(packages);
if (process.env.GITHUB_OUTPUT)
	appendFileSync(process.env.GITHUB_OUTPUT, `packages=${packages}\n`);
