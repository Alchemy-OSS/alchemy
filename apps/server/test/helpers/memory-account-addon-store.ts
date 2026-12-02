import type { AccountAddonPendingEvent } from "@alchemy/db/models/account-addon.model";

import {
	type AccountAddonRow,
	type AccountAddonStore,
	openedRow,
} from "../../src/billing/account-addon-store";

/**
 * `AccountAddonStore` in memory, with the same compare-and-set rules as
 * the MongoDB store, for the plan billing and account meter tests.
 */
export class MemoryAccountAddonStore implements AccountAddonStore {
	readonly rows: AccountAddonRow[] = [];

	private byId(id: string): AccountAddonRow | undefined {
		return this.rows.find((row) => row.id === id);
	}

	active(accountId: string, addonId: string): Promise<AccountAddonRow | null> {
		const row = this.rows.find(
			(item) =>
				item.accountId === accountId &&
				item.addonId === addonId &&
				item.status === "active"
		);
		return Promise.resolve(row ? { ...row } : null);
	}

	claim(
		id: string,
		from: Date,
		pending: AccountAddonPendingEvent
	): Promise<boolean> {
		const row = this.byId(id);
		if (
			!row ||
			row.pending ||
			row.meteredThrough.getTime() !== from.getTime()
		) {
			return Promise.resolve(false);
		}
		row.meteredThrough = pending.to;
		row.pending = pending;
		return Promise.resolve(true);
	}

	close(id: string): Promise<void> {
		const row = this.byId(id);
		if (row && !row.pending && row.status === "ended") {
			row.status = "closed";
		}
		return Promise.resolve();
	}

	end(accountId: string, addonId: string, at: Date): Promise<void> {
		for (const row of this.rows) {
			if (
				row.accountId === accountId &&
				row.addonId === addonId &&
				row.status === "active"
			) {
				row.endedAt = at;
				row.status = "ended";
			}
		}
		return Promise.resolve();
	}

	failed(id: string, error: string, nextAttemptAt: Date): Promise<void> {
		const row = this.byId(id);
		if (row) {
			row.attempts += 1;
			row.lastError = error;
			row.nextAttemptAt = nextAttemptAt;
		}
		return Promise.resolve();
	}

	meterable(now: Date): Promise<AccountAddonRow[]> {
		return Promise.resolve(
			this.rows
				.filter(
					(row) =>
						row.status !== "closed" &&
						(row.nextAttemptAt === null ||
							row.nextAttemptAt.getTime() <= now.getTime())
				)
				.map((row) => ({ ...row }))
		);
	}

	open(
		accountId: string,
		addonId: string,
		units: number,
		at: Date
	): Promise<void> {
		this.rows.push({
			...openedRow(accountId, addonId, units, at),
			id: `row_${this.rows.length + 1}`,
		});
		return Promise.resolve();
	}

	reported(id: string, pendingId: string): Promise<void> {
		const row = this.byId(id);
		if (row?.pending?.id === pendingId) {
			row.attempts = 0;
			row.lastError = null;
			row.nextAttemptAt = null;
			row.pending = null;
		}
		return Promise.resolve();
	}
}
