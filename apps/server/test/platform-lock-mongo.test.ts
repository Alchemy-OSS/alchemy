import { describe, expect } from "bun:test";
import {
	acquirePlatformLock,
	PlatformLock,
	releasePlatformLock,
} from "@alchemy/db/models/platform-lock.model";

import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * The shared lease (`platform_locks`): one holder at a time, a busy try is a
 * plain `false`, and a held lease is never upserted against, so the
 * database logs no duplicate-key error for it (#66).
 */

const itMongo = registerMongoSuite({ models: [PlatformLock] });
const MINUTE = 60_000;

describe("acquirePlatformLock", () => {
	itMongo("creates a missing lease for the first holder", async () => {
		const now = new Date("2026-12-18T10:00:00Z");
		expect(await acquirePlatformLock("t_lock", "a", MINUTE, now)).toBe(true);
		const doc = await PlatformLock.findById("t_lock").lean().exec();
		expect(doc?.lockedBy).toBe("a");
		expect(doc?.lockedUntil?.getTime()).toBe(now.getTime() + MINUTE);
	});

	itMongo(
		"refuses another holder while held, renews for the owner, hands over after expiry",
		async () => {
			const now = new Date("2026-12-18T10:00:00Z");
			const later = new Date(now.getTime() + 30_000);
			const expired = new Date(now.getTime() + 2 * MINUTE);
			expect(await acquirePlatformLock("t_lock", "a", MINUTE, now)).toBe(true);
			expect(await acquirePlatformLock("t_lock", "b", MINUTE, later)).toBe(
				false
			);
			expect(await acquirePlatformLock("t_lock", "a", MINUTE, later)).toBe(
				true
			);
			expect(await acquirePlatformLock("t_lock", "b", MINUTE, expired)).toBe(
				true
			);
			const doc = await PlatformLock.findById("t_lock").lean().exec();
			expect(doc?.lockedBy).toBe("b");
			expect(await PlatformLock.countDocuments({})).toBe(1);
		}
	);

	itMongo("a released lease is free for the next holder", async () => {
		const now = new Date("2026-12-18T10:00:00Z");
		expect(await acquirePlatformLock("t_lock", "a", MINUTE, now)).toBe(true);
		await releasePlatformLock("t_lock", "a");
		expect(await acquirePlatformLock("t_lock", "b", MINUTE, now)).toBe(true);
	});

	itMongo("parallel tries on a missing lease: exactly one wins", async () => {
		const now = new Date("2026-12-18T10:00:00Z");
		const holders = ["a", "b", "c", "d", "e"];
		const won = await Promise.all(
			holders.map((h) => acquirePlatformLock("t_race", h, MINUTE, now))
		);
		expect(won.filter(Boolean)).toHaveLength(1);
		const doc = await PlatformLock.findById("t_race").lean().exec();
		expect(doc?.lockedBy).toBe(holders[won.indexOf(true)]);
	});

	itMongo(
		"parallel tries on a held lease: all refused, the owner keeps it",
		async () => {
			const now = new Date("2026-12-18T10:00:00Z");
			expect(await acquirePlatformLock("t_held", "owner", MINUTE, now)).toBe(
				true
			);
			const won = await Promise.all(
				["b", "c", "d"].map((h) =>
					acquirePlatformLock("t_held", h, MINUTE, now)
				)
			);
			expect(won).toEqual([false, false, false]);
			const doc = await PlatformLock.findById("t_held").lean().exec();
			expect(doc?.lockedBy).toBe("owner");
		}
	);
});
