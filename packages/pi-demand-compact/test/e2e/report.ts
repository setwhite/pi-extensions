import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

// Fail before the generated module loads. Older --permission releases still allow network.
const verify = `
	for (const key of Object.keys(process.env)) delete process.env[key];
	if (!process.allowedNodeEnvironmentFlags.has("--allow-net") ||
		!process.permission ||
		["net", "child", "worker", "addons", "fs.write"].some(key => process.permission.has(key)) ||
		process.permission.has("fs.read", ".."))
		throw Error("Cannot restrict report.mjs permissions");
`;

export async function runReport(cwd: string, args: string[]) {
	const { stdout } = await run(
		process.execPath,
		[
			"--permission",
			"--allow-fs-read=report.mjs",
			"--allow-fs-read=CHANGELOG.md",
			`--import=data:text/javascript,${encodeURIComponent(verify)}`,
			"report.mjs",
			...args,
		],
		{ cwd, env: {}, timeout: 10000 },
	);
	return stdout.trim().split(/\r?\n/);
}
