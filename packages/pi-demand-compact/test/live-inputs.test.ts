import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runReport } from "./e2e/report.ts";
import { upstreamChangelog, upstreamReference } from "./e2e/upstream.ts";
import { temporaryDir } from "./temporary-dir.ts";

it("keeps the original upstream link type instead of treating every reference as an issue", async () => {
	const log = await upstreamChangelog();
	expect(upstreamReference(log, "10146")).toEqual({
		version: "1.5.1",
		url: "https://github.com/earendil-works/pi/pull/10146",
	});
	expect(upstreamReference(log, "12406").url).toMatch(/\/issues\/12406$/);
});

it("runs reports without parent secrets, network, child processes or unrelated file access", async () => {
	const dir = await temporaryDir();
	await writeFile(join(dir, "CHANGELOG.md"), "public");
	await writeFile(join(dir, "other.txt"), "private");
	await writeFile(
		join(dir, "report.mjs"),
		`
		import {readFileSync} from "node:fs";
		console.log(readFileSync("CHANGELOG.md", "utf8"), process.argv[2]);
		console.log(Object.keys(process.env).length, process.permission.has("net"), process.permission.has("child"), process.permission.has("fs.read", "other.txt"), process.permission.has("fs.write"));
	`,
	);
	if (!process.allowedNodeEnvironmentFlags.has("--allow-net")) {
		await expect(runReport(dir, [])).rejects.toThrow(/permission/i);
		return;
	}
	await expect(runReport(dir, ["--all"])).resolves.toEqual([
		"public --all",
		"0 false false false false",
	]);
});
