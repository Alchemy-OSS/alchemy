import { describe, expect, test } from "bun:test";
import { UNPAID_GRACE_DAYS } from "@alchemy/shared/billing-grace";
import type { Backup } from "@alchemy/shared/protocol";

import {
	FINAL_BACKUP_TIMEOUT_MS,
	runUnpaidGrace,
	UNPAID_WARNING_ACTIVITY,
	type UnpaidGraceDeps,
	type UnpaidGraceStore,
	type UnpaidServer,
} from "../src/billing/unpaid-grace";
import { newestWhenFull } from "../src/billing/unpaid-grace-store";

/**
 * Money review #2: the unpaid-server grace sweep against an in-memory
 * store and fixed clocks (no database, no timers).
 */

const DAY_MS = 24 * 60 * 60_000;
const SINCE = new Date("2026-12-01T00:00:00.000Z");
const day = (days: number, extraMs = 0) =>
	new Date(SINCE.getTime() + days * DAY_MS + extraMs);

/** A backup the agent holds; a larger `minute` is a newer one. */
const heldBackup = (minute: number, status: Backup["status"] = "ready") =>
	({
		createdAt: day(0, minute * 60_000).getTime(),
		id: `b-${minute}`,
		name: `Backup ${minute}`,
		sizeBytes: 10,
		status,
	}) as Backup;

interface Fake {
	activity: { message: string; type: string }[];
	backups: string[];
	deleted: string[];
	deps: UnpaidGraceDeps;
	emails: { subject: string; to: string }[];
	servers: Map<string, UnpaidServer & { gone?: boolean }>;
	uploaded: Set<string>;
	wakes: string[];
}

function fakeServer(id: string, extra: Partial<UnpaidServer> = {}) {
	return {
		billing: { unpaidSince: SINCE, unpaidWarnings: [] },
		id,
		name: `Server ${id}`,
		planId: "ember",
		trial: null,
		userId: "user-1",
		...extra,
	} satisfies UnpaidServer;
}

function makeFake(
	options: { connected?: boolean; retentionDays?: number } = {}
): Fake {
	const servers = new Map<string, UnpaidServer & { gone?: boolean }>();
	const fake: Omit<Fake, "deps"> = {
		activity: [],
		backups: [],
		deleted: [],
		emails: [],
		servers,
		uploaded: new Set(),
		wakes: [],
	};
	const live = (id: string) => {
		const server = servers.get(id);
		return server && !server.gone && server.billing.unpaidSince ? server : null;
	};
	const store: UnpaidGraceStore = {
		claimBackupFailure: (id, now) => {
			const final = live(id)?.billing.unpaidFinalBackup;
			if (!final || final.failureToldAt) {
				return Promise.resolve(false);
			}
			final.failureToldAt = now;
			return Promise.resolve(true);
		},
		claimFinalBackup: (id, now) => {
			const server = live(id);
			if (!server || server.billing.unpaidFinalBackup) {
				return Promise.resolve(false);
			}
			server.billing.unpaidFinalBackup = { backupId: null, startedAt: now };
			return Promise.resolve(true);
		},
		claimWarning: (id, warningDay) => {
			const server = live(id);
			const sent = server?.billing.unpaidWarnings ?? [];
			if (!server || sent.includes(warningDay)) {
				return Promise.resolve(false);
			}
			server.billing.unpaidWarnings = [...sent, warningDay];
			return Promise.resolve(true);
		},
		finalBackupUploaded: (id, backupId) =>
			Promise.resolve(fake.uploaded.has(`${id}:${backupId}`)),
		keepFinalBackup: (id, backupId) => {
			fake.backups.push(`kept ${id}:${backupId}`);
			return Promise.resolve();
		},
		listUnpaid: () =>
			Promise.resolve(
				[...servers.keys()].flatMap((id) => {
					const server = live(id);
					return server ? [structuredClone(server)] : [];
				})
			),
		ownerEmail: () => Promise.resolve("owner@example.test"),
		recordFinalBackupId: (id, backupId) => {
			const final = live(id)?.billing.unpaidFinalBackup;
			if (final && !final.backupId) {
				final.backupId = backupId;
			}
			return Promise.resolve();
		},
		stillUnpaid: (id) => Promise.resolve(live(id)),
	};
	const deps: UnpaidGraceDeps = {
		activity: (input) => {
			fake.activity.push({ message: input.message, type: input.type });
			return Promise.resolve();
		},
		createBackup: (id, name) => {
			fake.backups.push(`created ${id}`);
			return Promise.resolve({
				createdAt: day(14).getTime(),
				id: `b-${id}`,
				name,
				sizeBytes: 10,
				status: "creating",
			} as unknown as Backup);
		},
		deleteServer: (id) => {
			fake.deleted.push(id);
			const server = servers.get(id);
			if (server) {
				server.gone = true;
			}
			return Promise.resolve();
		},
		email: {
			send: (message) => {
				fake.emails.push({ subject: message.subject, to: message.to });
				return Promise.resolve(true);
			},
		},
		isConnected: () => options.connected ?? false,
		newestBackupWhenFull: () => Promise.resolve(null),
		offsiteRetentionDays: () => options.retentionDays ?? 0,
		paidAfterAll: () => Promise.resolve(false),
		paymentRefused: () => Promise.resolve(false),
		recordBackup: (id, backup) => {
			fake.backups.push(`offsite ${id}:${backup.id}`);
			return Promise.resolve();
		},
		store,
		wake: (id) => {
			fake.wakes.push(id);
			return Promise.resolve();
		},
		webUrl: "https://app.test",
	};
	return { ...fake, deps };
}

describe("unpaid grace sweep (money review #2)", () => {
	test("each warning email is sent once, on day 0, 7 and 13", async () => {
		const fake = makeFake();
		fake.servers.set("s1", fakeServer("s1"));
		for (const now of [day(0), day(0, 600_000), day(3), day(7), day(7, 1)]) {
			await runUnpaidGrace(fake.deps, now);
		}
		await runUnpaidGrace(fake.deps, day(13));
		await runUnpaidGrace(fake.deps, day(13, 600_000));
		expect(fake.emails).toHaveLength(3);
		expect(
			fake.emails.every((email) => email.to === "owner@example.test")
		).toBe(true);
		expect(
			fake.activity.filter((entry) => entry.type === UNPAID_WARNING_ACTIVITY)
		).toHaveLength(3);
		expect(fake.servers.get("s1")?.billing.unpaidWarnings).toEqual([0, 7, 13]);
		expect(fake.deleted).toEqual([]);
	});

	test("the email links to the page with the payment button", async () => {
		const fake = makeFake();
		fake.servers.set("a", fakeServer("a"));
		const sent: string[] = [];
		await runUnpaidGrace(
			{
				...fake.deps,
				email: {
					send: (message) => {
						sent.push(message.html);
						return Promise.resolve(true);
					},
				},
			},
			day(0)
		);
		expect(sent[0]).toContain(`${fake.deps.webUrl}/servers/a"`);
		expect(sent[0]).not.toContain("/servers/a/settings");
	});

	test("day 14 without offsite backups deletes through the delete path", async () => {
		const fake = makeFake({ retentionDays: 0 });
		fake.servers.set("s1", fakeServer("s1"));
		const result = await runUnpaidGrace(fake.deps, day(UNPAID_GRACE_DAYS));
		expect(result.deleted).toBe(1);
		expect(fake.deleted).toEqual(["s1"]);
		expect(fake.wakes).toEqual([]);
	});

	test("payment stops the clock: a paid server is never warned or deleted", async () => {
		const fake = makeFake();
		const server = fakeServer("s1");
		fake.servers.set("s1", server);
		await runUnpaidGrace(fake.deps, day(0));
		server.billing.unpaidSince = null;
		await runUnpaidGrace(fake.deps, day(7));
		await runUnpaidGrace(fake.deps, day(UNPAID_GRACE_DAYS + 1));
		expect(fake.emails).toHaveLength(1);
		expect(fake.deleted).toEqual([]);
	});

	test("a payment between the listing and the deletion wins", async () => {
		const fake = makeFake();
		fake.servers.set("s1", fakeServer("s1"));
		const { listUnpaid } = fake.deps.store;
		fake.deps.store.listUnpaid = async (now) => {
			const listed = await listUnpaid(now);
			const stored = fake.servers.get("s1");
			if (stored) {
				stored.billing.unpaidSince = null;
			}
			return listed;
		};
		await runUnpaidGrace(fake.deps, day(UNPAID_GRACE_DAYS));
		expect(fake.deleted).toEqual([]);
	});

	test("a server Polar says is paid is not deleted or backed up (#208)", async () => {
		const fake = makeFake({ retentionDays: 14 });
		fake.servers.set("s1", fakeServer("s1"));
		fake.deps.paidAfterAll = () => Promise.resolve(true);
		await runUnpaidGrace(fake.deps, day(UNPAID_GRACE_DAYS));
		expect(fake.wakes).toEqual([]);
		expect(fake.deleted).toEqual([]);
	});

	test("nothing is deleted until Polar answers (#208)", async () => {
		const fake = makeFake();
		fake.servers.set("s1", fakeServer("s1"));
		fake.deps.paidAfterAll = () => Promise.reject(new Error("polar is down"));
		await runUnpaidGrace(fake.deps, day(UNPAID_GRACE_DAYS));
		expect(fake.deleted).toEqual([]);
		fake.deps.paidAfterAll = () => Promise.resolve(false);
		await runUnpaidGrace(fake.deps, day(UNPAID_GRACE_DAYS, 600_000));
		expect(fake.deleted).toEqual(["s1"]);
	});

	test("a server already deleted is skipped", async () => {
		const fake = makeFake();
		fake.servers.set("s1", { ...fakeServer("s1"), gone: true });
		const result = await runUnpaidGrace(fake.deps, day(UNPAID_GRACE_DAYS + 3));
		expect(result).toEqual({ backups: 0, deleted: 0, warned: 0 });
		expect(fake.deleted).toEqual([]);
		expect(fake.emails).toEqual([]);
	});

	test("with offsite backups: wake, back up, copy offsite, keep it, then delete", async () => {
		const fake = makeFake({ retentionDays: 14 });
		fake.servers.set("s1", fakeServer("s1"));
		const start = day(UNPAID_GRACE_DAYS);
		await runUnpaidGrace(fake.deps, start);
		await runUnpaidGrace(fake.deps, start);
		expect(fake.wakes).toEqual(["s1"]);
		expect(fake.deleted).toEqual([]);

		fake.deps.isConnected = () => true;
		await runUnpaidGrace(fake.deps, new Date(start.getTime() + 600_000));
		expect(fake.backups).toEqual(["created s1", "offsite s1:b-s1"]);
		expect(fake.deleted).toEqual([]);

		await runUnpaidGrace(fake.deps, new Date(start.getTime() + 1_200_000));
		expect(fake.deleted).toEqual([]);

		fake.uploaded.add("s1:b-s1");
		await runUnpaidGrace(fake.deps, new Date(start.getTime() + 1_800_000));
		expect(fake.backups).toContain("kept s1:b-s1");
		expect(fake.deleted).toEqual(["s1"]);
	});

	test("a final backup that never completes is given up after the timeout", async () => {
		const fake = makeFake({ retentionDays: 7 });
		fake.servers.set("s1", fakeServer("s1"));
		const start = day(UNPAID_GRACE_DAYS);
		await runUnpaidGrace(fake.deps, start);
		await runUnpaidGrace(
			fake.deps,
			new Date(start.getTime() + FINAL_BACKUP_TIMEOUT_MS - 1)
		);
		expect(fake.deleted).toEqual([]);
		await runUnpaidGrace(
			fake.deps,
			new Date(start.getTime() + FINAL_BACKUP_TIMEOUT_MS)
		);
		expect(fake.deleted).toEqual(["s1"]);
		expect(fake.backups).toEqual([]);
		expect(
			fake.activity.some((entry) => entry.message.includes("could not be made"))
		).toBe(true);
	});

	test("a refused final backup is told once, then the time limit ends it (#209)", async () => {
		const fake = makeFake({ connected: true, retentionDays: 7 });
		fake.servers.set("s1", fakeServer("s1"));
		fake.deps.createBackup = () =>
			Promise.reject(new Error("Not enough free disk space for a backup"));
		const start = day(UNPAID_GRACE_DAYS);
		for (const wait of [0, 600_000, 1_200_000, 1_800_000]) {
			await runUnpaidGrace(fake.deps, new Date(start.getTime() + wait));
		}
		const told = fake.activity.filter((entry) =>
			entry.message.includes("Not enough free disk space")
		);
		expect(told).toHaveLength(1);
		expect(fake.deleted).toEqual([]);
		await runUnpaidGrace(
			fake.deps,
			new Date(start.getTime() + FINAL_BACKUP_TIMEOUT_MS)
		);
		expect(fake.deleted).toEqual(["s1"]);
	});

	test("without room for a backup the newest one is the final one (#209)", async () => {
		const fake = makeFake({ connected: true, retentionDays: 7 });
		fake.servers.set("s1", fakeServer("s1"));
		fake.deps.createBackup = () =>
			Promise.reject(new Error("Backup limit reached (20)"));
		const newest = heldBackup(20);
		fake.deps.newestBackupWhenFull = () => Promise.resolve(newest);
		const start = day(UNPAID_GRACE_DAYS);
		await runUnpaidGrace(fake.deps, start);
		await runUnpaidGrace(fake.deps, new Date(start.getTime() + 600_000));
		expect(fake.backups).toEqual([`offsite s1:${newest.id}`]);
		fake.uploaded.add(`s1:${newest.id}`);
		await runUnpaidGrace(fake.deps, new Date(start.getTime() + 1_200_000));
		expect(fake.backups).toContain(`kept s1:${newest.id}`);
		expect(fake.deleted).toEqual(["s1"]);
	});

	test("the newest backup counts only while the agent has no room (#209)", () => {
		const held = Array.from({ length: 19 }, (_, index) => heldBackup(index));
		expect(newestWhenFull([...held, heldBackup(50, "failed")])).toBeNull();
		const full = [...held, heldBackup(60, "creating")];
		expect(newestWhenFull(full)?.id).toBe("b-18");
	});

	test("a failing server does not stop the sweep for the others", async () => {
		const fake = makeFake();
		fake.servers.set("s1", fakeServer("s1"));
		fake.servers.set("s2", fakeServer("s2"));
		const { ownerEmail } = fake.deps.store;
		let first = true;
		fake.deps.store.ownerEmail = (userId) => {
			if (first) {
				first = false;
				return Promise.reject(new Error("users down"));
			}
			return ownerEmail(userId);
		};
		const result = await runUnpaidGrace(fake.deps, day(0));
		expect(result.warned).toBe(1);
		expect(fake.emails).toHaveLength(1);
	});
});
