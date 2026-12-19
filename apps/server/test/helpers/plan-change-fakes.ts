import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { planVolumeGbIn } from "@alchemy/shared/plans";

import { changeServerPlan } from "../../src/services/plan-change";
import { memoryUnpaidInvoices } from "./unpaid-invoices";

/** Plan changes without MongoDB: plain records, fake store, queue and billing. */

export const SERVER_ID = "65a000000000000000000001";
export const OWNER_ID = "owner-1";

/** fsn1 is a Hetzner location: its plans keep their Hetzner disk sizes. */
const EMBER_FSN1_GB = planVolumeGbIn("ember", "fsn1");

export type FakeServer = Record<string, unknown> & {
	_id: { toString: () => string };
};

export function fakeServer(fields: Record<string, unknown> = {}): FakeServer {
	return {
		_id: { toString: () => SERVER_ID },
		billing: { mode: "usage" },
		desiredState: "running",
		gameId: "minecraft-java",
		hetzner: { volumeGb: EMBER_FSN1_GB, volumeId: "vol-1" },
		location: "fsn1",
		planId: "ember",
		status: "hibernated",
		statusMessage: null,
		trial: null,
		userId: OWNER_ID,
		...fields,
	};
}

/** {@link fakeServer} typed as the server record the handlers read. */
export function fakeRecord(
	fields: Record<string, unknown> = {}
): GameServerDoc {
	return fakeServer(fields) as unknown as GameServerDoc;
}

/** Applies `$set` paths (one level of dots) to a copy, like Mongo would. */
function applySet(
	server: FakeServer,
	set: Record<string, unknown>
): FakeServer {
	const next: FakeServer = { ...server };
	for (const [path, value] of Object.entries(set)) {
		const [head, tail] = path.split(".");
		if (!head) {
			continue;
		}
		if (tail) {
			next[head] = { ...(next[head] as object), [tail]: value };
		} else {
			next[head] = value;
		}
	}
	return next;
}

export function fakeDeps(
	mode: "usage" | "subscription" | "disabled" = "usage",
	invoices = memoryUnpaidInvoices()
) {
	const updates: Record<string, unknown>[] = [];
	const jobs: string[] = [];
	let current: FakeServer | null = null;
	const deps = {
		billing: {
			changePlan: () => Promise.resolve({ updated: false }),
			mode,
			unpaid: { invoices },
		},
		hub: {
			call: () => Promise.resolve(undefined),
			isConnected: () => false,
		},
		queue: {
			enqueue: (_id: string, action: string) => {
				jobs.push(action);
				return Promise.resolve(undefined);
			},
			hasPendingJob: () => Promise.resolve(false),
		},
		store: {
			// The plan change re-reads the server under its lease (#64).
			findById: () => Promise.resolve(current),
			update: (_id: string, update: { $set: Record<string, unknown> }) => {
				updates.push(update.$set);
				current = current ? applySet(current, update.$set) : null;
				return Promise.resolve(current);
			},
		},
	};
	return {
		deps: deps as unknown as Parameters<typeof changeServerPlan>[0],
		jobs,
		setCurrent: (server: FakeServer) => {
			current = server;
		},
		updates,
	};
}

export async function change(
	server: FakeServer,
	planId: string,
	options: { extraStorageGb?: number } = {},
	mode: "usage" | "subscription" | "disabled" = "usage",
	invoices = memoryUnpaidInvoices()
) {
	const fake = fakeDeps(mode, invoices);
	fake.setCurrent(server);
	const result = await changeServerPlan(
		fake.deps,
		server as unknown as GameServerDoc,
		planId,
		"user-1",
		options
	);
	return { ...fake, result };
}
