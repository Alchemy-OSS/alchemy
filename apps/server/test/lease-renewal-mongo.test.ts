import { describe, expect } from "bun:test";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { tryWithLease } from "../src/lib/server-action-lock";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { waitFor } from "./helpers/wait";

const itMongo = registerMongoSuite({ models: [PlatformLock] });

const LEASE_MS = 300;

function busy(): never {
	throw new Error("busy");
}

describe("lease renewal in MongoDB (#89 L4)", () => {
	itMongo(
		"extends the lease while its holder runs, then deletes it",
		async () => {
			let release: () => void = () => undefined;
			const step = new Promise<void>((resolve) => {
				release = resolve;
			});
			const holding = tryWithLease("l4-mongo", LEASE_MS, () => step, busy);
			// Past two lease periods, by polling the clock (no fixed sleep).
			const until = Date.now() + LEASE_MS * 2;
			await waitFor(() => Date.now() >= until, { timeoutMs: 5000 });
			const row = await PlatformLock.findById("l4-mongo").lean().exec();
			expect(row?.lockedUntil?.getTime() ?? 0).toBeGreaterThan(Date.now());
			await expect(
				tryWithLease("l4-mongo", LEASE_MS, () => Promise.resolve(1), busy)
			).rejects.toThrow("busy");
			release();
			await holding;
			expect(await PlatformLock.countDocuments({ _id: "l4-mongo" })).toBe(0);
		}
	);
});
