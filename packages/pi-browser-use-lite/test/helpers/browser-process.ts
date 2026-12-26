import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { listenFetchable } from "./listen.ts";

const run = promisify(execFile);
const limits = { timeout: 3000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 };

export function clientPid(connections: string, local: number, remote: number) {
	const matches = connections
		.trim()
		.split(/\r?\n/)
		.map((line) => line.trim().split(/\s+/))
		.filter(
			([proto, src, dest, state]) =>
				proto === "TCP" &&
				src === `127.0.0.1:${remote}` &&
				dest === `127.0.0.1:${local}` &&
				state === "ESTABLISHED",
		);
	const pid = matches[0]?.[4];
	if (matches.length !== 1 || !pid || !/^[1-9]\d*$/.test(pid))
		throw new Error("Cannot identify a unique browser connection");
	return pid;
}

// Resolve the client half of this specific socket, never a browser elsewhere on the machine.
export async function checkProcess(local: number, remote: number) {
	if (process.platform !== "win32")
		throw new Error("Vivaldi process verification requires Windows");
	const table = await run("netstat.exe", ["-ano", "-p", "TCP"], limits);
	const pid = clientPid(table.stdout, local, remote);
	const tasks = await run(
		"tasklist.exe",
		["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"],
		limits,
	);
	const row = /^"([^"]+)","(\d+)",/m.exec(tasks.stdout);
	if (row?.[1]?.toLowerCase() !== "vivaldi.exe" || row[2] !== pid)
		throw new Error("Manual tests require Vivaldi; another process connected");
}

export async function verifyWorker(
	probe: (port: number) => Promise<unknown>,
	check = checkProcess,
) {
	const proof = randomUUID();
	let verified = false;
	let failure: unknown;
	const server = createServer(async (req, res) => {
		const { remotePort, localPort } = req.socket;
		if (
			req.method !== "GET" ||
			req.url !== "/pi-vivaldi-check" ||
			!localPort ||
			!remotePort
		) {
			res.writeHead(404).end();
			return;
		}
		try {
			await check(localPort, remotePort);
			if (req.socket.destroyed) return;
			verified = true;
			res.writeHead(200, { "Cache-Control": "no-store" }).end(proof);
		} catch (error) {
			failure = error;
			res.writeHead(403).end();
		}
	});
	try {
		const worker = await probe(await listenFetchable(server));
		if (!verified || worker !== proof)
			throw new Error(
				"Vivaldi verification failed; reload the companion from this checkout",
			);
		return proof;
	} catch (error) {
		throw failure ?? error;
	} finally {
		server.close();
		server.closeAllConnections();
	}
}
