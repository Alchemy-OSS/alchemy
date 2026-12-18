import { describe, expect } from "bun:test";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { tryWithLease } from "../src/lib/server-action-lock";
import { sleep } from "../src/lib/sleep";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({ models: [PlatformLock] });

const LEASE_MS = 300;

function busy(): never {
	throw new Error("busy");
}

describe("lease renewal in MongoDB (#89 L4)", () => {
	itMongo(
		"extends the lease while its holder runs, then deletes it",
		async () => {
			const holding = tryWithLease(
				"l4-mongo",
				LEASE_MS,
				() => sleep(LEASE_MS * 3),
				busy
			);
			await sleep(LEASE_MS * 2);
			const row = await PlatformLock.findById("l4-mongo").lean().exec();
			expect(row?.lockedUntil?.getTime() ?? 0).toBeGreaterThan(Date.now());
			await expect(
				tryWithLease("l4-mongo", LEASE_MS, () => Promise.resolve(1), busy)
			).rejects.toThrow("busy");
			await holding;
			expect(await PlatformLock.countDocuments({ _id: "l4-mongo" })).toBe(0);
		}
	);
});
