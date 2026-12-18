import { randomUUID } from "node:crypto";
import {
	acquirePlatformLock,
	PlatformLock,
} from "@alchemy/db/models/platform-lock.model";
import { conflict } from "./errors";
import { sleep } from "./sleep";

/**
 * #64: short leases on `platform_locks` that make a read-then-write step
 * run once across every API process. The row is removed on release (not
 * just cleared), so per-server locks do not pile up; a holder that dies
 * leaves a lease that expires after `leaseMs`.
 */
interface LeaseStore {
	acquire: (name: string, holder: string, leaseMs: number) => Promise<boolean>;
	release: (name: string, holder: string) => Promise<void>;
}

const mongoLeases: LeaseStore = {
	acquire: (name, holder, leaseMs) =>
		acquirePlatformLock(name, holder, leaseMs),
	release: async (name, holder) => {
		await PlatformLock.deleteOne({ _id: name, lockedBy: holder })
			.exec()
			.catch(() => undefined);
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
	};
	return () => {
		leases = mongoLeases;
	};
}

function release(name: string, holder: string): Promise<void> {
	return leases.release(name, holder);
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
	try {
		return await run();
	} finally {
		await release(name, holder);
	}
}

const WAIT_STEP_MS = 25;

/**
 * Run `run` under the lease `name`, waiting for it. A lost holder's lease
 * expires after `leaseMs`, so keep `leaseMs` short. #89 (N3): the wait is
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
	try {
		return await run();
	} finally {
		await release(name, holder);
	}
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
