import type { GameServerFlex } from "@alchemy/db/models/game-server-flex";

import { FlexBilling } from "../../src/flex/billing";
import { newFlexLedger } from "../../src/flex/ledger";
import { FlexMeter } from "../../src/flex/meter";
import type { FlexNotifier } from "../../src/flex/notify";
import {
	FLEX_RUNNING_STATUSES,
	type FlexFlags,
	type FlexRecord,
	type FlexStore,
} from "../../src/flex/store";
import { createTestCredits } from "./credits-fakes";

/**
 * Test doubles of Flex plans (issue #117): the ledgers in memory (each
 * method applies its rule at once, as the MongoDB store's single
 * conditional write does), the real credits wallet on fake Polar.
 */

const RUNNING: readonly string[] = FLEX_RUNNING_STATUSES;

const sameLedger = (a: GameServerFlex, b: GameServerFlex): boolean =>
	a.hours === b.hours &&
	a.month === b.month &&
	(a.paidUntil?.getTime() ?? null) === (b.paidUntil?.getTime() ?? null) &&
	(a.pending?.id ?? null) === (b.pending?.id ?? null);

const isRunning = (record: FlexRecord): boolean =>
	record.desiredState === "running" && RUNNING.includes(record.status);

export class MemoryFlexStore implements FlexStore {
	readonly records = new Map<string, FlexRecord>();
	/** Swaps that lose the race on purpose (another writer came first). */
	loseNextSwaps = 0;

	add(record: Partial<FlexRecord> & Pick<FlexRecord, "id">): FlexRecord {
		const full: FlexRecord = {
			desiredState: "running",
			flex: newFlexLedger("flex-4-eu", new Date("2026-12-01T10:00:00.000Z")),
			gameId: "minecraft-java",
			name: "Flex test",
			status: "active",
			userId: "user-1",
			...record,
		};
		this.records.set(full.id, structuredClone(full));
		return full;
	}

	ledger(serverId: string): GameServerFlex {
		const record = this.records.get(serverId);
		if (!record) {
			throw new Error(`no record ${serverId}`);
		}
		return structuredClone(record.flex);
	}

	set(serverId: string, fields: Partial<FlexRecord>): void {
		const record = this.records.get(serverId);
		if (record) {
			Object.assign(record, structuredClone(fields));
		}
	}

	get(serverId: string): Promise<FlexRecord | null> {
		const record = this.records.get(serverId);
		return Promise.resolve(record ? structuredClone(record) : null);
	}

	flag(serverId: string, flags: FlexFlags): Promise<void> {
		const record = this.records.get(serverId);
		if (record) {
			record.flex = { ...record.flex, ...structuredClone(flags) };
		}
		return Promise.resolve();
	}

	running(): Promise<FlexRecord[]> {
		return Promise.resolve(
			[...this.records.values()]
				.filter(isRunning)
				.map((r) => structuredClone(r))
		);
	}

	unsettled(): Promise<FlexRecord[]> {
		return Promise.resolve(
			[...this.records.values()]
				.filter((record) => record.flex.pending && !isRunning(record))
				.map((record) => structuredClone(record))
		);
	}

	swap(
		serverId: string,
		expected: GameServerFlex,
		next: GameServerFlex
	): Promise<boolean> {
		const record = this.records.get(serverId);
		if (this.loseNextSwaps > 0) {
			this.loseNextSwaps -= 1;
			return Promise.resolve(false);
		}
		if (!(record && sameLedger(record.flex, expected))) {
			return Promise.resolve(false);
		}
		record.flex = structuredClone(next);
		return Promise.resolve(true);
	}
}

/** A notifier that records what it was asked to say. */
export function recordingNotifier() {
	const sent: { hoursLeft?: number; kind: "low" | "out"; serverId: string }[] =
		[];
	const notify: FlexNotifier = {
		creditLow: (record, hoursLeft) => {
			sent.push({ hoursLeft, kind: "low", serverId: record.id });
			return Promise.resolve();
		},
		creditOut: (record) => {
			sent.push({ kind: "out", serverId: record.id });
			return Promise.resolve();
		},
	};
	return { notify, sent };
}

/** Flex billing and its meter on the real wallet (fake Polar, hand clock). */
export function createFlexWorld(
	options: { billingEnabled?: boolean; start?: string } = {}
) {
	const credits = createTestCredits({
		billingEnabled: options.billingEnabled,
		start: options.start ?? "2026-12-01T10:00:00.000Z",
	});
	const store = new MemoryFlexStore();
	const billing = new FlexBilling({
		now: credits.clock.now,
		store,
		wallet: credits.credits.wallet,
	});
	const { notify, sent } = recordingNotifier();
	const slept: string[] = [];
	const meter = new FlexMeter({
		billing,
		notify,
		now: credits.clock.now,
		sleep: (serverId) => {
			slept.push(serverId);
			store.set(serverId, {
				desiredState: "hibernated",
				status: "hibernating",
			});
			return Promise.resolve();
		},
		store,
	});
	return { ...credits, billing, meter, sent, slept, store };
}
