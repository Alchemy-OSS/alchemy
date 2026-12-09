import { describe, expect, test } from "bun:test";
import { STATIC_IP_NOTICE_DAYS } from "@alchemy/shared/static-ip-notice";

import {
	type LegacyStaticIpDeps,
	runLegacyStaticIp,
	STATIC_IP_LAPSED_ACTIVITY,
	STATIC_IP_NOTICE_ACTIVITY,
} from "../src/addons/static-ip-legacy";

/**
 * Money review #5: the one notice per owner of pre-v5 Floating IPs and,
 * in subscription billing, the end of the ones nobody bought, against an
 * in-memory store and fixed clocks.
 */

const DAY_MS = 24 * 60 * 60_000;
const NOW = new Date("2026-12-01T09:00:00.000Z");

interface FakeServer {
	bought?: boolean;
	id: string;
	name: string;
	noticeAt: Date | null;
	off?: boolean;
	userId: string;
}

function makeFake(options: {
	failEmail?: boolean;
	mode?: "subscription" | "usage";
	noEmail?: boolean;
	servers: FakeServer[];
}) {
	const servers = new Map(options.servers.map((s) => [s.id, { ...s }]));
	const emails: { subject: string; text: string; to: string }[] = [];
	const activity: { serverId?: string; type: string }[] = [];
	const deps: LegacyStaticIpDeps = {
		activity: (input) => {
			activity.push({ serverId: input.serverId, type: input.type });
			return Promise.resolve();
		},
		email: options.noEmail
			? null
			: {
					send: (message) => {
						if (options.failEmail) {
							return Promise.reject(new Error("smtp down"));
						}
						emails.push(message);
						return Promise.resolve(true);
					},
				},
		mode: options.mode ?? "usage",
		store: {
			claimNotice: (ids, at) => {
				const claimed = ids.filter((id) => {
					const server = servers.get(id);
					if (!server || server.noticeAt) {
						return false;
					}
					server.noticeAt = at;
					return true;
				});
				return Promise.resolve(claimed);
			},
			listUnbought: (before) =>
				Promise.resolve(
					[...servers.values()].filter(
						(s) =>
							!(s.off || s.bought) &&
							s.noticeAt !== null &&
							s.noticeAt.getTime() <= before.getTime()
					)
				),
			listUnnoticed: () => {
				const owners = new Map<string, FakeServer[]>();
				for (const server of servers.values()) {
					if (!(server.noticeAt || server.off)) {
						owners.set(server.userId, [
							...(owners.get(server.userId) ?? []),
							server,
						]);
					}
				}
				return Promise.resolve(
					[...owners].map(([userId, list]) => ({ servers: list, userId }))
				);
			},
			ownerEmail: (userId) => Promise.resolve(`${userId}@example.test`),
			releaseNotice: (ids, at) => {
				for (const id of ids) {
					const server = servers.get(id);
					if (server?.noticeAt?.getTime() === at.getTime()) {
						server.noticeAt = null;
					}
				}
				return Promise.resolve();
			},
		},
		turnOff: (serverId) => {
			const server = servers.get(serverId);
			if (!server || server.off) {
				return Promise.resolve(false);
			}
			server.off = true;
			return Promise.resolve(true);
		},
		webUrl: "https://app.test",
	};
	return { activity, deps, emails, servers };
}

const server = (id: string, userId: string, noticeAt: Date | null = null) => ({
	id,
	name: `Server ${id}`,
	noticeAt,
	userId,
});

describe("pre-v5 Floating IP notice (money review #5)", () => {
	test("each owner gets one email naming all their servers, once", async () => {
		const fake = makeFake({
			servers: [server("a", "u1"), server("b", "u1"), server("c", "u2")],
		});
		expect((await runLegacyStaticIp(fake.deps, NOW)).noticed).toBe(3);
		expect(fake.emails.map((email) => email.to).sort()).toEqual([
			"u1@example.test",
			"u2@example.test",
		]);
		const first = fake.emails.find((email) => email.to === "u1@example.test");
		expect(first?.text).toContain("- Server a\n- Server b");
		expect(fake.servers.get("a")?.noticeAt).toEqual(NOW);
		expect(
			fake.activity.filter((a) => a.type === STATIC_IP_NOTICE_ACTIVITY)
		).toHaveLength(3);
		expect((await runLegacyStaticIp(fake.deps, NOW)).noticed).toBe(0);
		expect(fake.emails).toHaveLength(2);
	});

	test("a failed email records nothing, so billing cannot start untold", async () => {
		const fake = makeFake({ failEmail: true, servers: [server("a", "u1")] });
		expect((await runLegacyStaticIp(fake.deps, NOW)).noticed).toBe(0);
		expect(fake.servers.get("a")?.noticeAt).toBeNull();
	});

	test("without a mail transport nobody is marked as told", async () => {
		const fake = makeFake({ noEmail: true, servers: [server("a", "u1")] });
		await runLegacyStaticIp(fake.deps, NOW);
		expect(fake.servers.get("a")?.noticeAt).toBeNull();
	});

	test("subscription billing turns off an unbought one only after the notice period", async () => {
		const justBefore = new Date(
			NOW.getTime() - STATIC_IP_NOTICE_DAYS * DAY_MS + 1
		);
		const due = new Date(NOW.getTime() - STATIC_IP_NOTICE_DAYS * DAY_MS);
		const fake = makeFake({
			mode: "subscription",
			servers: [
				server("early", "u1", justBefore),
				server("due", "u1", due),
				{ ...server("paid", "u1", due), bought: true },
			],
		});
		expect((await runLegacyStaticIp(fake.deps, NOW)).turnedOff).toBe(1);
		expect(fake.servers.get("due")?.off).toBe(true);
		expect(fake.servers.get("early")?.off).toBeUndefined();
		expect(fake.servers.get("paid")?.off).toBeUndefined();
		expect(fake.activity).toContainEqual({
			serverId: "due",
			type: STATIC_IP_LAPSED_ACTIVITY,
		});
	});

	test("usage billing never turns one off (the meter bills it)", async () => {
		const due = new Date(NOW.getTime() - STATIC_IP_NOTICE_DAYS * DAY_MS);
		const fake = makeFake({ servers: [server("due", "u1", due)] });
		expect((await runLegacyStaticIp(fake.deps, NOW)).turnedOff).toBe(0);
	});
});
