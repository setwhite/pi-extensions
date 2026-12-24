import { afterEach, describe, expect, it, vi } from "vitest";
import { createHerdrClient } from "../../src/herdr/index.ts";
import { createTransport, type Transport } from "../../src/herdr/socket.ts";
import { type FakeHerdr, startFakeHerdr } from "../support/socket-server.ts";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
	for (const cleanup of cleanups.reverse()) {
		await cleanup();
	}
	cleanups.length = 0;
});

function track(server: FakeHerdr): void {
	cleanups.push(() => server.close());
}

function useTransport(server: FakeHerdr): Transport {
	const transport = createTransport(server.endpoint);
	cleanups.push(() => transport.close());
	return transport;
}

describe("abort", () => {
	it("destroys the pending socket when a request is aborted", async () => {
		const server = await startFakeHerdr(() => undefined);
		track(server);
		const transport = useTransport(server);
		const controller = new AbortController();

		const pending = transport.request(
			"agent.wait",
			{},
			{ timeoutMs: 500, signal: controller.signal },
		);
		await vi.waitFor(() => expect(server.requests).toHaveLength(1), {
			timeout: 5_000,
		});
		controller.abort();

		await expect(pending).rejects.toMatchObject({ code: "herdr_aborted" });
		await vi.waitFor(() => expect(server.openSockets()).toBe(0));
	});

	it("destroys the pending socket when agent.wait is aborted", async () => {
		const server = await startFakeHerdr(() => undefined);
		track(server);
		const client = createHerdrClient(server.endpoint);
		cleanups.push(() => client.close());
		const controller = new AbortController();

		const pending = client.waitAgent("w1:p1", ["idle"], 500, controller.signal);
		await vi.waitFor(() => expect(server.requests).toHaveLength(1), {
			timeout: 5_000,
		});
		controller.abort();

		await expect(pending).rejects.toMatchObject({ code: "herdr_aborted" });
		await vi.waitFor(() => expect(server.openSockets()).toBe(0));
	});
});
