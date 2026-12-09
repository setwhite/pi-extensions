import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { exportFileName } from "../view/index.ts";

const EXPORT_NAME_ATTEMPTS = 100;

function exportDir(cwd: string, dir: string): string {
	return dir === "" ? cwd : resolve(cwd, dir);
}

function assertPlainName(name: string, pattern: string): void {
	if (name === "" || name === "." || name === ".." || /[\\/]/.test(name)) {
		throw new Error(
			`commands.export.fileNamePattern must be a file name, got "${pattern}"`,
		);
	}
}

export function writeExportFile(
	cwd: string,
	dir: string,
	pattern: string,
	text: string,
): string {
	const target = exportDir(cwd, dir);
	const name = exportFileName(pattern, new Date());
	// 先判名字：模板写坏时别为一个注定失败的名字建目录
	assertPlainName(name, pattern);
	mkdirSync(target, { recursive: true });

	const dot = name.lastIndexOf(".");
	const stem = dot === -1 ? name : name.slice(0, dot);
	const suffix = dot === -1 ? "" : name.slice(dot);

	for (let attempt = 1; attempt <= EXPORT_NAME_ATTEMPTS; attempt += 1) {
		const path = join(
			target,
			attempt === 1 ? name : `${stem}-${attempt}${suffix}`,
		);
		try {
			// wx：文件已存在就抛 EEXIST，不覆盖别人的东西
			writeFileSync(path, text, { encoding: "utf-8", flag: "wx" });
			return path;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
	}

	throw new Error(`pi-todo: no free file name for ${name} in ${target}`);
}
