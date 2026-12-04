/// <reference types="bun" />
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import { ApiRequestError } from "./api-request";
import {
	FILES_FRESH_MS,
	makeQueryClient,
	QUERY_FRESH_MS,
	shouldRetryQuery,
} from "./query-client";
import { counted, visit } from "./testing/queries";

const START = new Date("2026-12-01T10:00:00.000Z");

/** Move the clock the query cache reads (Date.now) forward. */
function later(ms: number): void {
	setSystemTime(new Date(Date.now() + ms));
}

afterEach(() => {
	setSystemTime();
});

describe("tab switches read the cache instead of the API", () => {
	test("back on a tab within the fresh time: no second request", async () => {
		setSystemTime(START);
		const client = makeQueryClient();
		const backups = counted();
		await visit(client, ["servers", "s1", "backups"], backups.fn);
		later(10_000);
		await visit(client, ["servers", "s1", "backups"], backups.fn);
		later(10_000);
		await visit(client, ["servers", "s1", "backups"], backups.fn);
		expect(backups.calls()).toBe(1);
		client.clear();
	});

	test("once the fresh time is over, the next visit asks again", async () => {
		setSystemTime(START);
		const client = makeQueryClient();
		const members = counted();
		await visit(client, ["servers", "s1", "members"], members.fn);
		later(QUERY_FRESH_MS + 1);
		await visit(client, ["servers", "s1", "members"], members.fn);
		expect(members.calls()).toBe(2);
		client.clear();
	});

	test("a change made through a mutation always shows: invalidated data reloads on the next visit", async () => {
		setSystemTime(START);
		const client = makeQueryClient();
		const schedules = counted();
		const key = ["servers", "s1", "schedules"];
		await visit(client, key, schedules.fn);
		await client.invalidateQueries({ queryKey: ["servers", "s1"] });
		later(1000);
		await visit(client, key, schedules.fn);
		expect(schedules.calls()).toBe(2);
		client.clear();
	});

	test("a file listing, written by the game, reloads sooner than other tab data", async () => {
		setSystemTime(START);
		const client = makeQueryClient();
		const files = counted();
		const worlds = counted();
		const filesKey = ["servers", "s1", "files", ""];
		const worldsKey = ["servers", "s1", "worlds"];
		await visit(client, filesKey, files.fn, FILES_FRESH_MS);
		await visit(client, worldsKey, worlds.fn);
		later(FILES_FRESH_MS + 1);
		await visit(client, filesKey, files.fn, FILES_FRESH_MS);
		await visit(client, worldsKey, worlds.fn);
		expect(files.calls()).toBe(2);
		expect(worlds.calls()).toBe(1);
		client.clear();
	});

	test("each browser page load gets its own cache", () => {
		const first = makeQueryClient();
		const second = makeQueryClient();
		first.setQueryData(["account"], { email: "a@example.com" });
		expect(second.getQueryData(["account"])).toBeUndefined();
	});
});

describe("failed reads", () => {
	test("auth, permission and not-found answers are never retried", () => {
		for (const status of [400, 401, 403, 404, 409, 429]) {
			expect(
				shouldRetryQuery(0, new ApiRequestError(status, "x", "refused"))
			).toBe(false);
		}
	});

	test("server and network errors are retried twice, then given up", () => {
		const outage = new ApiRequestError(503, "unavailable", "down");
		expect(shouldRetryQuery(0, outage)).toBe(true);
		expect(shouldRetryQuery(1, outage)).toBe(true);
		expect(shouldRetryQuery(2, outage)).toBe(false);
		const offline = new TypeError("Failed to fetch");
		expect(shouldRetryQuery(0, offline)).toBe(true);
		expect(shouldRetryQuery(2, offline)).toBe(false);
	});
});
