import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import {
	acquirePlatformLock,
	releasePlatformLock,
} from "@alchemy/db/models/platform-lock.model";

import { conflict } from "../lib/errors";
import type { AddonPayer } from "./quote";

/**
 * One change at a time per paid add-on (Security B3 and M5): buying,
 * resizing or stopping an add-on of a server (or of an account) holds a lock
 * named after the payer and the add-on, so two quick requests can never both
 * read the old state and both charge. A second change while one runs is
 * refused with 409 `busy`. Calls nested inside one change (the backup space
 * service calling the payment port) share the lock instead of waiting on it.
 */

/** How long a change may hold its lock before another API instance may take it over. */
export const ADDON_CHANGE_LEASE_MS = 60_000;

/** Takes and gives back a named lock; `holder` is unique per change. */
export interface LockClaims {
	acquire: (name: string, holder: string) => Promise<boolean>;
	release: (name: string, holder: string) => Promise<void>;
}

/** A `platform_locks` lease shared by every API instance, held at most `leaseMs`. */
export function platformLockClaims(leaseMs: number): LockClaims {
	return {
		acquire: (name, holder) => acquirePlatformLock(name, holder, leaseMs),
		release: releasePlatformLock,
	};
}

/** The lease of one add-on change (production). */
export const PLATFORM_LOCK_CLAIMS: LockClaims = platformLockClaims(
	ADDON_CHANGE_LEASE_MS
);

/** Locks of one process (unit tests, a preview without a database). */
export function memoryLockClaims(): LockClaims {
	const held = new Set<string>();
	return {
		acquire: (name) => {
			if (held.has(name)) {
				return Promise.resolve(false);
			}
			held.add(name);
			return Promise.resolve(true);
		},
		release: (name) => {
			held.delete(name);
			return Promise.resolve();
		},
	};
}

export function addonChangeLockName(
	payer: AddonPayer,
	addonId: string
): string {
	const owner = payer.serverId ?? `account-${payer.accountId}`;
	return `addon-change:${owner}:${addonId}`;
}

export const addonChangeBusy = () =>
	conflict(
		"Another change of this add-on is in progress; try again in a moment",
		"busy"
	);

export class AddonChangeLock {
	private readonly claims: LockClaims;
	private readonly held = new AsyncLocalStorage<ReadonlySet<string>>();

	constructor(claims: LockClaims) {
		this.claims = claims;
	}

	/** Runs `change` holding the lock of (payer, add-on); 409 `busy` while another change holds it. */
	async run<T>(
		payer: AddonPayer,
		addonId: string,
		change: () => Promise<T>
	): Promise<T> {
		const name = addonChangeLockName(payer, addonId);
		const held = this.held.getStore();
		if (held?.has(name)) {
			return await change();
		}
		const holder = randomUUID();
		if (!(await this.claims.acquire(name, holder))) {
			throw addonChangeBusy();
		}
		try {
			return await this.held.run(new Set([...(held ?? []), name]), change);
		} finally {
			// A failed release only delays the next change until the lease ends.
			await this.claims.release(name, holder).catch(() => undefined);
		}
	}
}
