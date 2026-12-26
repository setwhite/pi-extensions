import { expect, it, vi } from "vitest";
import { Bridge } from "../../src/bridge/index.ts";
import { clientPid, verifyWorker } from "../helpers/browser-process.ts";

vi.mock("../helpers/browser-process.ts", { spy: true });

import { VivaldiBridge } from "../helpers/vivaldi.ts";

it("binds runner, SDK traffic and cleanup to the same companion without falling back to ordinary actions", async () => {
	const options = { port: 0, hostVersion: "1.0.0" };
	const runner = new VivaldiBridge(options);
	const sdk = new VivaldiBridge(options);
	const send = vi.spyOn(Bridge.prototype, "send").mockResolvedValue(undefined);
	const client = crypto.randomUUID();
	vi.mocked(verifyWorker).mockResolvedValueOnce(client);
	try {
		await expect(sdk.send("tab.new")).rejects.toThrow("verified");
		expect(send).not.toHaveBeenCalled();
		await runner.verify();
		await expect(sdk.verify()).rejects.toThrow("one Vivaldi");
		const params = { sessionKey: "disposable" };
		const opts = { timeoutMs: 1000 };
		await sdk.send("tab.new", params, opts);
		await runner.send("automation.cleanup", params);
		expect(send.mock.calls).toEqual([
			["test.vivaldi", { client, action: "tab.new", params }, opts],
			[
				"test.vivaldi",
				{ client, action: "automation.cleanup", params },
				undefined,
			],
		]);
	} finally {
		send.mockRestore();
	}
});

it("checks only the reverse side of the challenge socket and rejects ambiguity", () => {
	const row = "TCP 127.0.0.1:3030 127.0.0.1:4000 ESTABLISHED 123";
	const owner = "TCP 127.0.0.1:4000 127.0.0.1:3030 ESTABLISHED 321";
	expect(clientPid(`${row}\n${owner}`, 4000, 3030)).toBe("123");
	expect(() => clientPid(owner, 4000, 3030)).toThrow();
	expect(() => clientPid(`${row}\n${row}`, 4000, 3030)).toThrow();
});

it("verifies possession of the loopback response and refuses non-browser clients", async () => {
	const probe = async (port: number) =>
		(await fetch(`http://127.0.0.1:${port}/pi-vivaldi-check`)).text();
	expect(await verifyWorker(probe, async () => {})).toHaveLength(36);
	await expect(
		verifyWorker(
			async () => "fake",
			async () => {},
		),
	).rejects.toThrow("verification failed");
	await expect(
		verifyWorker(probe, async () => {
			throw new Error("not Vivaldi");
		}),
	).rejects.toThrow("not Vivaldi");
});
