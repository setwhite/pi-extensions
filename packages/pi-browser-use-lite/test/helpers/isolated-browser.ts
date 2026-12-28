/**
 * 一个干净的 Chromium：临时配置目录、无界面、扩展副本轮询随机端口。
 * 不碰开发者自己的浏览器和桥，所以不用授权，也不怕抢命令。
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Bridge } from "../../src/bridge/index.ts";
import { HOST_VERSION } from "../../src/config/index.ts";

const EXTENSION = fileURLToPath(
	new URL("../../browser-extension/", import.meta.url),
);
const CONNECT_MS = 30_000;

/** 正式版 Chrome 137 起不再认 --load-extension，所以不在候选里。 */
const CANDIDATES = [
	process.env.PI_E2E_BROWSER,
	"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
	"C:/Program Files/Microsoft/Edge/Application/msedge.exe",
	"/usr/bin/chromium",
	"/usr/bin/chromium-browser",
	"/usr/bin/microsoft-edge",
	"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
	"/Applications/Chromium.app/Contents/MacOS/Chromium",
];

export function browserPath(): string | undefined {
	return CANDIDATES.find((path) => path && existsSync(path));
}

async function freePort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolve) =>
		server.listen(0, "127.0.0.1", () => resolve()),
	);
	const address = server.address();
	await new Promise((resolve) => server.close(resolve));
	if (address === null || typeof address === "string")
		throw new Error("no free port");
	return address.port;
}

/** 扩展副本只改默认端口，其余与发布的一致。 */
async function copyExtension(to: string, port: number): Promise<void> {
	await cp(EXTENSION, to, { recursive: true });
	const file = join(to, "background/transport.js");
	const source = await readFile(file, "utf8");
	const patched = source.replace(
		"DEFAULT_PORT = 17_318",
		`DEFAULT_PORT = ${port}`,
	);
	if (patched === source) throw new Error("DEFAULT_PORT not found");
	await writeFile(file, patched);
}

async function stop(child: ChildProcess): Promise<void> {
	if (child.exitCode !== null) return;
	const exited = new Promise((resolve) => child.once("exit", resolve));
	if (process.platform === "win32")
		spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
			stdio: "ignore",
		});
	else child.kill();
	await exited;
}

export async function launchBrowser({ scale = 1 } = {}) {
	const path = browserPath();
	if (path === undefined)
		throw new Error("set PI_E2E_BROWSER to a Chromium or Edge executable");
	const root = await mkdtemp(join(tmpdir(), "pi-browser-"));
	const extension = join(root, "extension");
	const port = await freePort();
	await copyExtension(extension, port);
	const downloads = join(root, "downloads");
	await mkdir(join(root, "profile/Default"), { recursive: true });
	await writeFile(
		join(root, "profile/Default/Preferences"),
		JSON.stringify({ download: { default_directory: downloads } }),
	);
	const bridge = new Bridge({ port, hostVersion: HOST_VERSION });
	await bridge.start();
	const child = spawn(
		path,
		[
			`--user-data-dir=${join(root, "profile")}`,
			`--load-extension=${extension}`,
			"--headless=new",
			"--no-first-run",
			"--no-default-browser-check",
			"--window-size=1280,900",
			`--force-device-scale-factor=${scale}`,
			"about:blank",
		],
		{ stdio: "ignore" },
	);
	async function close() {
		await bridge.stop();
		await stop(child);
		await rm(root, { recursive: true, force: true, maxRetries: 20 });
	}
	const { connected } = await bridge.waitForFirstPoll(CONNECT_MS);
	if (!connected) {
		await close();
		throw new Error(`${path} did not load the extension`);
	}
	return { bridge, port, downloads, close };
}
