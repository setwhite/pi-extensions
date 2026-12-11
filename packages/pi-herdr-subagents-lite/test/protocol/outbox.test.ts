import { EventEmitter, once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { readdir, readFile, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	type AtomicIo,
	createOutbox,
	type Envelope,
	entryOf,
	keyOf,
	type OutboxPolicy,
	parseOutbox,
} from "../../src/protocol/index.ts";

const SESSION = "session-a";
const OTHER = "session-b";

function envelope(overrides: Partial<Envelope> = {}): Envelope {
	return {
		id: "alpha",
		status: "done",
		paths: {},
		runKey: "1700000000000-abcdefgh-alpha",
		seq: 1,
		...overrides,
	};
}

function policy(overrides: Partial<OutboxPolicy> = {}): OutboxPolicy {
	return { now: 1_000, retentionMs: 1_000, maxEntries: 5, ...overrides };
}

function tempOutbox(io?: AtomicIo) {
	const dir = mkdtempSync(join(tmpdir(), "pi-herdr-outbox-"));
	const path = join(dir, "outbox.json");
	return { dir, path, outbox: createOutbox(path, io) };
}

describe("outbox", () => {
	it("两次独立写入交错提交时，两条结算都保留", async () => {
		const { path, outbox } = tempOutbox();
		const renameGate = new EventEmitter();
		const publishing = once(renameGate, "publishing");
		const release = once(renameGate, "release");
		const other = createOutbox(path, {
			async rename(from, to) {
				renameGate.emit("publishing");
				await release;
				await rename(from, to);
			},
			delay: async () => undefined,
		});

		const write = other.add(OTHER, [envelope()], policy());
		await publishing;
		try {
			await outbox.add(SESSION, [envelope()], policy());
		} finally {
			renameGate.emit("release");
			await write;
		}

		expect(
			(await outbox.read(policy())).map((entry) => entry.sessionId).sort(),
		).toEqual([SESSION, OTHER]);
	});

	it("queues a settlement once even when it is added twice", async () => {
		const { outbox } = tempOutbox();
		const alpha = envelope();

		await outbox.add(SESSION, [alpha], policy());
		await outbox.add(SESSION, [alpha], policy());

		expect((await outbox.read(policy())).map((entry) => entry.key)).toEqual([
			keyOf(SESSION, alpha),
		]);
	});

	it("keeps each stalled window apart without a new seq", async () => {
		const { outbox } = tempOutbox();
		const stall = envelope({
			status: "running",
			notice: "stalled",
			silentMs: 30,
		});

		await outbox.add(SESSION, [stall], policy({ now: 1_000 }));
		await outbox.add(
			SESSION,
			[{ ...stall, silentMs: 60 }],
			policy({ now: 2_000 }),
		);

		expect(await outbox.read(policy({ now: 2_000 }))).toHaveLength(2);
	});

	it("keeps two settlements of the same run apart", async () => {
		const { outbox } = tempOutbox();

		await outbox.add(SESSION, [envelope({ seq: 1 })], policy());
		await outbox.add(
			SESSION,
			[envelope({ seq: 2, status: "needs_input" })],
			policy(),
		);

		expect(await outbox.read(policy())).toHaveLength(2);
	});

	it("counts the same settlement once per session", async () => {
		const { outbox } = tempOutbox();

		await outbox.add(SESSION, [envelope()], policy());
		await outbox.add(OTHER, [envelope()], policy());

		const keys = (await outbox.read(policy())).map((entry) => entry.key);
		expect(keys).toEqual([
			keyOf(SESSION, envelope()),
			keyOf(OTHER, envelope()),
		]);
	});

	it("drops entries past the retention window", async () => {
		const { outbox } = tempOutbox();
		await outbox.add(
			SESSION,
			[envelope()],
			policy({ now: 1_000, retentionMs: 500 }),
		);

		expect(
			await outbox.read(policy({ now: 1_500, retentionMs: 500 })),
		).toHaveLength(1);
		expect(await outbox.read(policy({ now: 1_501, retentionMs: 500 }))).toEqual(
			[],
		);
	});

	it("keeps only the newest entries when the file would grow", async () => {
		const { outbox, path } = tempOutbox();
		const capped = policy({ retentionMs: 0, maxEntries: 2 });

		for (const seq of [1, 2, 3]) {
			await outbox.add(SESSION, [envelope({ seq })], capped);
		}

		expect(
			(await outbox.read(capped)).map((entry) => entry.envelope.seq),
		).toEqual([2, 3]);
		expect(await readdir(`${path}.d`)).toHaveLength(2);
	});

	it("drops the oldest entry of the fullest session, never another session's only entry", async () => {
		const { outbox } = tempOutbox();
		const capped = policy({ retentionMs: 0, maxEntries: 2 });
		await outbox.add(
			OTHER,
			[envelope({ seq: 1 }), envelope({ seq: 2 })],
			capped,
		);

		await outbox.add(SESSION, [envelope({ seq: 9 })], capped);

		expect(
			(await outbox.read(capped)).map((entry) => entry.key).sort(),
		).toEqual([
			keyOf(SESSION, envelope({ seq: 9 })),
			keyOf(OTHER, envelope({ seq: 2 })),
		]);
	});

	it("ignores a corrupt file", async () => {
		const { path, outbox } = tempOutbox();
		writeFileSync(path, "not json");

		expect(await outbox.read(policy())).toEqual([]);
		expect(parseOutbox("{}")).toEqual([]);
	});

	it("writes a settlement atomically and leaves no temporary file", async () => {
		const { path, outbox } = tempOutbox();

		await outbox.add(SESSION, [envelope()], policy());

		expect(await readdir(`${path}.d`)).toEqual([
			expect.stringMatching(/\.json$/),
		]);
	});

	it("removes the settled entry and leaves no receipt for the new format", async () => {
		const { path, outbox } = tempOutbox();
		await outbox.add(SESSION, [envelope()], policy());

		await outbox.acknowledge([keyOf(SESSION, envelope())]);

		expect(await outbox.read(policy())).toEqual([]);
		expect(await readdir(`${path}.d`)).toEqual([]);
	});

	it("acknowledging a delivered batch keeps later arrivals and other sessions", async () => {
		const { outbox } = tempOutbox();
		await outbox.add(SESSION, [envelope()], policy());
		const delivered = await outbox.read(policy());
		await outbox.add(SESSION, [envelope({ seq: 2 })], policy());
		await outbox.add(OTHER, [envelope()], policy());

		await outbox.acknowledge(delivered.map((entry) => entry.key));

		expect((await outbox.read(policy())).map((entry) => entry.key)).toEqual([
			keyOf(SESSION, envelope({ seq: 2 })),
			keyOf(OTHER, envelope()),
		]);
	});

	it("replays legacy entries without changing their file and remembers delivery across restarts", async () => {
		const { path, outbox } = tempOutbox();
		const original = JSON.stringify([
			entryOf(SESSION, envelope(), policy().now),
		]);
		writeFileSync(path, original);
		const pending = await outbox.read(policy());
		expect(pending).toHaveLength(1);

		await outbox.acknowledge(pending.map((entry) => entry.key));

		expect(await createOutbox(path).read(policy())).toEqual([]);
		expect(await readFile(path, "utf8")).toBe(original);
	});

	it("keeps the previous file when the replace fails", async () => {
		const { path } = tempOutbox();
		await createOutbox(path).add(SESSION, [envelope()], policy());
		const failing: AtomicIo = {
			rename: async () => {
				const error: NodeJS.ErrnoException = new Error("ENOENT");
				error.code = "ENOENT";
				throw error;
			},
			delay: async () => undefined,
		};

		await expect(
			createOutbox(path, failing).add(
				SESSION,
				[envelope({ seq: 9 })],
				policy(),
			),
		).rejects.toMatchObject({
			code: "ENOENT",
		});
		expect(
			(await createOutbox(path).read(policy())).map(
				(entry) => entry.envelope.seq,
			),
		).toEqual([1]);
		expect(await readdir(`${path}.d`)).toEqual([
			expect.stringMatching(/\.json$/),
		]);
	});
});
