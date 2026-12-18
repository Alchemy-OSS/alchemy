import { randomUUID } from "node:crypto";
import {
	acquirePlatformLock,
	PlatformLock,
} from "@alchemy/db/models/platform-lock.model";
import { conflict } from "./errors";
import { createLogger } from "./logger";
import { sleep } from "./sleep";

/**
 * #64: short leases on `platform_locks` that make a read-then-write step
 * run once across every API process. The row is removed on release (not
 * just cleared), so per-server locks do not pile up; a holder that dies
 * leaves a lease that expires after `leaseMs`. #89 (L4): a holder that is
 * still running renews its lease (`runHolding`), so a step slower than
 * its lease is never taken over and run a second time.
 */
interface LeaseStore {
	acquire: (name: string, holder: string, leaseMs: number) => Promise<boolean>;
	release: (name: string, holder: string) => Promise<void>;
	/**
	 * Extend `holder`'s lease to `leaseMs` from now. Never creates a lease
	 * (a renewal that lands after the release must not take it again).
	 * Returns false when `holder` no longer owns it.
	 */
	renew: (name: string, holder: string, leaseMs: number) => Promise<boolean>;
}

const log = createLogger("leases");

const mongoLeases: LeaseStore = {
	acquire: (name, holder, leaseMs) =>
		acquirePlatformLock(name, holder, leaseMs),
	release: async (name, holder) => {
		await PlatformLock.deleteOne({ _id: name, lockedBy: holder })
			.exec()
			.catch(() => undefined);
	},
	renew: async (name, holder, leaseMs) => {
		const lockedUntil = new Date(Date.now() + leaseMs);
		const result = await PlatformLock.updateOne(
			{ _id: name, lockedBy: holder },
			{ $set: { lockedUntil } }
		).exec();
		return result.matchedCount > 0;
	},
};

let leases: LeaseStore = mongoLeases;

/**
 * Unit tests without MongoDB (SKIP_MONGO lane): hold leases in this
 * process instead. Returns the function that puts MongoDB back.
 */
export function useMemoryLeases(): () => void {
	const held = new Map<string, { holder: string; until: number }>();
	leases = {
		acquire: (name, holder, leaseMs) => {
			const now = Date.now();
			const current = held.get(name);
			if (current && current.holder !== holder && current.until > now) {
				return Promise.resolve(false);
			}
			held.set(name, { holder, until: now + leaseMs });
			return Promise.resolve(true);
		},
		release: (name, holder) => {
			if (held.get(name)?.holder === holder) {
				held.delete(name);
			}
			return Promise.resolve();
		},
		renew: (name, holder, leaseMs) => {
			const current = held.get(name);
			if (current?.holder !== holder) {
				return Promise.resolve(false);
			}
			current.until = Date.now() + leaseMs;
			return Promise.resolve(true);
		},
	};
	return () => {
		leases = mongoLeases;
	};
}

/** How often a running holder renews: three times per lease. */
export function renewEveryMs(leaseMs: number): number {
	return Math.max(1, Math.floor(leaseMs / 3));
}

async function renew(name: string, holder: string, leaseMs: number) {
	const kept = await leases.renew(name, holder, leaseMs).catch(() => false);
	if (!kept) {
		log.warn("lease lost while its holder is still running", { name });
	}
}

/**
 * Run `run` while holding the lease `name`: renew it every
 * `renewEveryMs(leaseMs)` until `run` settles, then wait for a renewal in
 * flight and release it. Only a holder that stopped (a dead process, a
 * database it cannot reach for a whole lease) loses its lease.
 */
async function runHolding<T>(
	name: string,
	holder: string,
	leaseMs: number,
	run: () => Promise<T>
): Promise<T> {
	let renewing: Promise<void> = Promise.resolve();
	const heartbeat = setInterval(() => {
		renewing = renewing.then(() => renew(name, holder, leaseMs));
	}, renewEveryMs(leaseMs));
	heartbeat.unref?.();
	try {
		return await run();
	} finally {
		clearInterval(heartbeat);
		await renewing;
		await leases.release(name, holder);
	}
}

/** Run `run` under the lease `name`, or return `held()` while another holds it. */
export async function tryWithLease<T>(
	name: string,
	leaseMs: number,
	run: () => Promise<T>,
	held: () => never
): Promise<T> {
	const holder = randomUUID();
	if (!(await leases.acquire(name, holder, leaseMs))) {
		held();
	}
	return await runHolding(name, holder, leaseMs, run);
}

const WAIT_STEP_MS = 25;

/**
 * Run `run` under the lease `name`, waiting for it. A lost holder's lease
 * expires after `leaseMs` (a running one renews it), so keep `leaseMs` short. #89 (N3): the wait is
 * also capped (default twice the lease): a lease that other holders keep
 * taking ends in 409 `action_in_progress` (a webhook then fails and is
 * delivered again) instead of a request that never answers.
 */
export async function waitWithLease<T>(
	name: string,
	leaseMs: number,
	run: () => Promise<T>,
	maxWaitMs = leaseMs * 2
): Promise<T> {
	const holder = randomUUID();
	const deadline = Date.now() + maxWaitMs;
	while (!(await leases.acquire(name, holder, leaseMs))) {
		if (Date.now() >= deadline) {
			throw conflict(
				"This is busy with another request; try again in a moment",
				"action_in_progress"
			);
		}
		await sleep(WAIT_STEP_MS + Math.floor(Math.random() * WAIT_STEP_MS));
	}
	return await runHolding(name, holder, leaseMs, run);
}

/**
 * #64: one direct game action (power, reinstall) per server at a time,
 * across every API process. A second request while one runs gets 409
 * `action_in_progress` instead of a second call to the agent, so a double
 * click or two tabs restart or reinstall once.
 */
export const SERVER_ACTION_LEASE_MS = 5 * 60_000;

export function serverActionLockName(serverId: string): string {
	return `server-action:${serverId}`;
}

export function withServerActionLock<T>(
	serverId: string,
	run: () => Promise<T>,
	leaseMs = SERVER_ACTION_LEASE_MS
): Promise<T> {
	return tryWithLease(serverActionLockName(serverId), leaseMs, run, () => {
		throw conflict(
			"Another action is already running on this server; try again when it finishes",
			"action_in_progress"
		);
	});
}
