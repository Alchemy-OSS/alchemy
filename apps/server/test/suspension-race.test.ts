import { describe, expect, it } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import { suspendServer } from "../src/billing/suspension";

const ID = "507f1f77bcf86cd799439011";

function server(status: string, suspendedAt: Date | null = null) {
	return {
		_id: { toString: () => ID },
		status,
		suspendedAt,
	} as unknown as GameServerDoc;
}

/** A store whose guarded write misses while the status differs. */
function racingStore(statuses: string[]) {
	const sets: unknown[] = [];
	const writes: unknown[] = [];
	let now = statuses[0] ?? "running";
	let reads = 0;
	return {
		sets,
		store: {
			findById: () => {
				reads += 1;
				now = statuses[reads] ?? now;
				return Promise.resolve(server(now));
			},
			update: (_id: string, set: unknown, filter: { status: string }) => {
				writes.push(filter);
				sets.push(set);
				return Promise.resolve(
					filter.status === now ? server("suspended", new Date()) : null
				);
			},
		},
		writes,
	};
}

function deps(store: unknown, jobs: string[]) {
	return {
		logActivity: () => Promise.resolve(),
		queue: {
			cancelQueued: () => Promise.resolve(0),
			enqueue: (_id: string, action: string) => {
				jobs.push(action);
				return Promise.resolve({} as never);
			},
			hasPendingJob: () => Promise.resolve(jobs.length > 0),
		},
		store,
	} as never;
}

const LAPSE = {
	paymentFailed: true,
	reason: "payment failed",
	subscriptionId: "sub_1",
};

describe("billing suspension race (#89 M5)", () => {
	it("re-reads and suspends when the status changed after the first read", async () => {
		// Read as hibernated; it woke (running) before the write.
		const { store, writes } = racingStore(["running", "running"]);
		const jobs: string[] = [];
		await suspendServer(deps(store, jobs), server("hibernated"), LAPSE);
		expect(writes).toHaveLength(2);
		expect(jobs).toEqual(["hibernate"]);
	});

	it("stops quietly when the server became unsuspendable meanwhile", async () => {
		const { store, writes } = racingStore(["running", "deleted"]);
		const jobs: string[] = [];
		await suspendServer(deps(store, jobs), server("hibernated"), LAPSE);
		expect(writes).toHaveLength(1);
		expect(jobs).toEqual([]);
	});

	it("takes the suspension back when its hibernation cannot be queued", async () => {
		const { sets, store } = racingStore(["active"]);
		const failing = {
			logActivity: () => Promise.resolve(),
			queue: {
				cancelQueued: () => Promise.resolve(0),
				enqueue: () => Promise.reject(new Error("queue is down")),
			},
			store,
		} as never;
		await expect(
			suspendServer(failing, server("active"), LAPSE)
		).rejects.toThrow("queue is down");
		expect(sets).toHaveLength(2);
		expect(sets[1]).toMatchObject({ $set: { suspendedAt: null } });
	});

	it("queues the hibernation a suspended server still lacks, once", async () => {
		const suspended = server("active", new Date(Date.now() - 60_000));
		const store = {
			findById: () => Promise.resolve(suspended),
			update: () => Promise.reject(new Error("not called")),
		};
		const jobs: string[] = [];
		await suspendServer(deps(store, jobs), suspended, LAPSE);
		await suspendServer(deps(store, jobs), suspended, LAPSE);
		expect(jobs).toEqual(["hibernate"]);
	});

	it("throws so the webhook is retried when every attempt misses", async () => {
		const store = {
			findById: () => Promise.resolve(server("running")),
			update: () => Promise.resolve(null),
		};
		await expect(
			suspendServer(deps(store, []), server("running"), LAPSE)
		).rejects.toThrow("retry the event");
	});
});
