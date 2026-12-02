import { afterEach, describe, expect, test } from "bun:test";

import { mongoTestsEnabled } from "./mongo";

const MISSING_BINARY = "/nonexistent/alchemy-test/mongod";
const savedBinary = process.env.MONGOMS_SYSTEM_BINARY;

afterEach(() => {
	if (savedBinary === undefined) {
		delete process.env.MONGOMS_SYSTEM_BINARY;
	} else {
		process.env.MONGOMS_SYSTEM_BINARY = savedBinary;
	}
});

describe("mongoTestsEnabled (the switch of the Mongo-backed tests)", () => {
	test("SKIP_MONGO=1 skips without looking for a binary", async () => {
		process.env.MONGOMS_SYSTEM_BINARY = MISSING_BINARY;
		expect(await mongoTestsEnabled({ SKIP_MONGO: "1" })).toBe(false);
	});

	test("SKIP_MONGO=1 with REQUIRE_MONGO=1 is refused", async () => {
		await expect(
			mongoTestsEnabled({ REQUIRE_MONGO: "1", SKIP_MONGO: "1" })
		).rejects.toThrow("contradict");
	});

	test("a missing binary skips, unless REQUIRE_MONGO=1 makes it a failure", async () => {
		process.env.MONGOMS_SYSTEM_BINARY = MISSING_BINARY;
		expect(await mongoTestsEnabled({})).toBe(false);
		await expect(mongoTestsEnabled({ REQUIRE_MONGO: "1" })).rejects.toThrow(
			"MongoDB unavailable and REQUIRE_MONGO=1"
		);
	});
});
