import { Bridge, type SendOptions } from "../../src/bridge/index.ts";
import type { ActionName } from "../../src/protocol/index.ts";
import { verifyWorker } from "./browser-process.ts";

// All SDK sessions in this run share one companion, not one per concurrent task.
export class VivaldiBridge extends Bridge {
	private static client: string | undefined;

	async verify() {
		if (VivaldiBridge.client)
			throw new Error("Already bound to one Vivaldi companion");
		VivaldiBridge.client = await verifyWorker((port) =>
			super.send("test.vivaldi", { port }),
		);
	}

	override async send(
		action: ActionName,
		params?: Record<string, unknown>,
		options?: SendOptions,
	) {
		const client = VivaldiBridge.client;
		if (!client) throw new Error("Vivaldi has not been verified");
		return super.send("test.vivaldi", { client, action, params }, options);
	}
}
