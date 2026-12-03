import { describe, expect, it } from "vitest";
import type { Envelope } from "../../src/protocol/index.ts";
import { enqueue } from "../../src/run/batch.ts";
import type { BatchState } from "../../src/run/state.ts";

function batchState(overrides: Partial<BatchState> = {}): BatchState {
	return {
		stopped: false,
		onBatch: undefined,
		pending: [],
		batchTimer: undefined,
		aggregateWindowMs: 1000,
		...overrides,
	};
}

const envelope: Envelope = { id: "alpha", status: "done", paths: {} };

describe("batch queue", () => {
	it("discards envelopes after the session stopped", () => {
		const state = batchState({ stopped: true });

		enqueue(state, envelope);

		expect(state.pending).toEqual([]);
		expect(state.batchTimer).toBeUndefined();
	});

	it("holds envelopes until the aggregate window elapses", async () => {
		const delivered: Envelope[][] = [];
		const state = batchState({
			aggregateWindowMs: 10,
			onBatch: (batch) => delivered.push(batch),
		});

		enqueue(state, envelope);
		expect(delivered).toEqual([]);
		await new Promise((resolve) => setTimeout(resolve, 30));

		expect(delivered).toEqual([[envelope]]);
	});
});
