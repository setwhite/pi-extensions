import { type Dirent, readdirSync } from "node:fs";
import { resolve } from "node:path";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import type { Config } from "../config/index.ts";
import { compareByName } from "./text.ts";

type Subcommand = { name: string; description: string };

/** 只列当前一层，路径原样拼回，不动用户敲的大小写与分隔符。 */
function completeImport(
	typed: string,
	sessionCwd: string,
): AutocompleteItem[] | null {
	const quote = typed[0] === '"' || typed[0] === "'" ? typed[0] : "";
	const body = quote === "" ? typed : typed.slice(1);
	// 引号已闭合：路径写完了，没有可补的
	if (quote !== "" && body.endsWith(quote)) return null;
	const cut = Math.max(body.lastIndexOf("/"), body.lastIndexOf("\\"));
	const typedDir = cut === -1 ? "" : body.slice(0, cut + 1);
	const partial = body.slice(cut + 1);
	let entries: Dirent[];
	try {
		entries = readdirSync(
			typedDir === "" ? sessionCwd : resolve(sessionCwd, typedDir),
			{ withFileTypes: true },
		);
	} catch {
		// 目录不存在或读不了：没有候选，让用户自己敲
		return null;
	}
	const items = entries
		.filter((entry) => entry.name.startsWith(partial))
		.filter((entry) => partial.startsWith(".") || !entry.name.startsWith("."))
		.sort(compareByName)
		.map((entry) => {
			const isDir = entry.isDirectory();
			const path = `${typedDir}${entry.name}${isDir ? "/" : ""}`;
			// Pi 补全命令参数时不会移除光标后的引号，补到文件再闭合。
			const mark = quote === "" ? '"' : quote;
			const value =
				quote !== "" || /[\s"']/.test(path)
					? `${mark}${path}${isDir ? "" : mark}`
					: path;
			return {
				value: `import ${value}`,
				label: isDir ? `${entry.name}/` : entry.name,
			};
		});
	return items.length > 0 ? items : null;
}

export function createCompleter(
	config: Config,
	cwd: () => string,
	subcommands: readonly Subcommand[],
): (prefix: string) => AutocompleteItem[] | null {
	return (prefix) => {
		const space = prefix.indexOf(" ");
		if (space === -1) {
			const items = subcommands
				.filter((sub) => sub.name.startsWith(prefix))
				.map((sub) => ({
					// import 后面还要跟路径，补完留一个空格
					value: sub.name === "import" ? "import " : sub.name,
					label: sub.name,
					description: sub.description,
				}));
			return items.length > 0 ? items : null;
		}
		if (prefix.slice(0, space) !== "import" || !config.commands.import.enabled)
			return null;
		return completeImport(prefix.slice(space + 1), cwd());
	};
}
