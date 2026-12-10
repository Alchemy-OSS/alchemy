import { describe, expect, test } from "bun:test";

import { isolatedDatabaseUri } from "./helpers/mongo";

describe("isolatedDatabaseUri (TEST_MONGO_URL)", () => {
	test("appends the suffix to the URL's database name", () => {
		expect(
			isolatedDatabaseUri("mongodb://127.0.0.1:27917/alchemy-test", "7-ab")
		).toBe("mongodb://127.0.0.1:27917/alchemy-test-7-ab");
	});

	test("defaults the database name and keeps the options", () => {
		expect(isolatedDatabaseUri("mongodb://127.0.0.1:27917", "x")).toBe(
			"mongodb://127.0.0.1:27917/alchemy-test-x"
		);
		expect(
			isolatedDatabaseUri("mongodb://h1:1,h2:2/?replicaSet=rs0", "x")
		).toBe("mongodb://h1:1,h2:2/alchemy-test-x?replicaSet=rs0");
		expect(
			isolatedDatabaseUri(
				"mongodb+srv://u:p@db.example/t?retryWrites=true",
				"x"
			)
		).toBe("mongodb+srv://u:p@db.example/t-x?retryWrites=true");
	});

	test("refuses a URL that is not mongodb://", () => {
		expect(() => isolatedDatabaseUri("http://127.0.0.1:27917/t", "x")).toThrow(
			"TEST_MONGO_URL is not a mongodb:// URL"
		);
	});
});
