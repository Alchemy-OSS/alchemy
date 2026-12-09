import { describe, expect, test } from "bun:test";

import {
	CLOUDFLARE_API_URL,
	CloudflareDns,
	CloudflareDnsError,
	NODE_RECORD_COMMENT,
} from "../src/nodes/cloudflare-dns";

/**
 * The Cloudflare DNS client of node names against a fake Cloudflare (the
 * `fetch` it is given, never the network): one A record per name, created,
 * corrected and deleted, each call idempotent; a record Alchemy did not
 * make is never touched; and the API token is in the Authorization header
 * only, never in an error.
 */

const TOKEN = "cf-token-not-real-0123456789abcdef";
const ZONE = "0123456789abcdef0123456789abcdef";
const NAME = "6753a1b2c3d4e5f601234567.node.example.com";
const RECORDS = `/zones/${ZONE}/dns_records`;

interface FakeRecord {
	comment?: string | null;
	content: string;
	id: string;
	name: string;
	proxied?: boolean;
	ttl?: number;
	type: string;
}

interface Sent {
	authorization: string | undefined;
	body: unknown;
	method: string;
	url: string;
}

/** A Cloudflare zone in memory, behind the client's `fetch`. */
function fakeCloudflare(options: { proxied?: boolean } = {}) {
	const records = new Map<string, FakeRecord>();
	const sent: Sent[] = [];
	let nextId = 1;
	/** Answer the next matching call with this instead. */
	let failure: {
		body: string;
		on: (sent: Sent) => boolean;
		status: number;
	} | null = null;
	const json = (status: number, body: unknown) =>
		new Response(JSON.stringify(body), { status });
	const ok = (result: unknown) =>
		json(200, { errors: [], result, success: true });
	const fetchLike = (
		url: string,
		init?: { body?: string; headers?: Record<string, string>; method?: string }
	): Promise<Response> => {
		const call: Sent = {
			authorization: init?.headers?.authorization,
			body: init?.body === undefined ? undefined : JSON.parse(init.body),
			method: init?.method ?? "GET",
			url,
		};
		sent.push(call);
		if (failure?.on(call)) {
			const { body, status } = failure;
			failure = null;
			return Promise.resolve(new Response(body, { status }));
		}
		const parsed = new URL(url);
		const id = parsed.pathname.slice(`/client/v4${RECORDS}`.length + 1);
		if (call.method === "GET") {
			const name = parsed.searchParams.get("name.exact");
			return Promise.resolve(
				ok(
					[...records.values()].filter(
						(record) =>
							record.name === name &&
							record.type === parsed.searchParams.get("type")
					)
				)
			);
		}
		if (call.method === "POST") {
			const record = {
				...(call.body as Omit<FakeRecord, "id">),
				id: `rec${nextId}`,
			};
			nextId += 1;
			records.set(record.id, record);
			return Promise.resolve(ok(record));
		}
		if (!records.has(id)) {
			return Promise.resolve(
				json(404, {
					errors: [{ code: 81_044, message: "Record does not exist." }],
					success: false,
				})
			);
		}
		if (call.method === "PUT") {
			records.set(id, { ...(call.body as Omit<FakeRecord, "id">), id });
			return Promise.resolve(ok(records.get(id)));
		}
		records.delete(id);
		return Promise.resolve(ok({ id }));
	};
	const dns = new CloudflareDns({
		fetch: fetchLike,
		proxied: options.proxied ?? false,
		token: TOKEN,
		zoneId: ZONE,
	});
	return {
		dns,
		failNext: (on: (sent: Sent) => boolean, status: number, body: string) => {
			failure = { body, on, status };
		},
		methods: () => sent.map((call) => call.method),
		records,
		sent,
	};
}

const ours = (
	content: string,
	extra: Partial<FakeRecord> = {}
): FakeRecord => ({
	comment: NODE_RECORD_COMMENT,
	content,
	id: "kept",
	name: NAME,
	proxied: false,
	ttl: 60,
	type: "A",
	...extra,
});

describe("CloudflareDns", () => {
	test("upsert creates one DNS-only A record of the name, marked as Alchemy's", async () => {
		const { dns, records, sent } = fakeCloudflare();
		await dns.upsert(NAME, "198.51.100.7");
		expect([...records.values()]).toEqual([
			{
				comment: NODE_RECORD_COMMENT,
				content: "198.51.100.7",
				id: "rec1",
				name: NAME,
				proxied: false,
				ttl: 60,
				type: "A",
			},
		]);
		expect(sent.map((call) => call.method)).toEqual(["GET", "POST"]);
		// The zone's records endpoint, the exact name, the token as a bearer header.
		expect(sent[0]?.url).toBe(
			`${CLOUDFLARE_API_URL}${RECORDS}?type=A&name.exact=${NAME}&per_page=100`
		);
		expect(sent[1]?.url).toBe(`${CLOUDFLARE_API_URL}${RECORDS}`);
		for (const call of sent) {
			expect(call.authorization).toBe(`Bearer ${TOKEN}`);
			expect(call.url).not.toContain(TOKEN);
			expect(JSON.stringify(call.body ?? null)).not.toContain(TOKEN);
		}
	});

	test("upsert again is a read only; a new address corrects the same record", async () => {
		const { dns, methods, records } = fakeCloudflare();
		await dns.upsert(NAME, "198.51.100.7");
		await dns.upsert(NAME, "198.51.100.7");
		expect(methods()).toEqual(["GET", "POST", "GET"]);
		await dns.upsert(NAME, "198.51.100.8");
		expect(methods().slice(3)).toEqual(["GET", "PUT"]);
		expect(
			[...records.values()].map((record) => [record.id, record.content])
		).toEqual([["rec1", "198.51.100.8"]]);
	});

	test("a proxied design writes proxied records with Cloudflare's automatic TTL, and corrects a DNS-only one", async () => {
		const { dns, records } = fakeCloudflare({ proxied: true });
		records.set("kept", ours("198.51.100.7"));
		await dns.upsert(NAME, "198.51.100.7");
		expect(records.get("kept")).toMatchObject({ proxied: true, ttl: 1 });
	});

	test("extra records of the name are removed, so the name has one address", async () => {
		const { dns, records } = fakeCloudflare();
		records.set("kept", ours("198.51.100.7"));
		records.set("stale", ours("198.51.100.99", { id: "stale" }));
		await dns.upsert(NAME, "198.51.100.7");
		expect([...records.keys()]).toEqual(["kept"]);
	});

	test("a record Alchemy did not make is left alone: upsert and remove both refuse", async () => {
		for (const comment of [null, undefined, "somebody else's"]) {
			const { dns, methods, records } = fakeCloudflare();
			const foreign = ours("203.0.113.9", { comment });
			records.set("kept", foreign);
			const upsert = await dns
				.upsert(NAME, "198.51.100.7")
				.catch((error: unknown) => error);
			expect(upsert).toBeInstanceOf(CloudflareDnsError);
			expect((upsert as CloudflareDnsError).status).toBe(409);
			expect((upsert as Error).message).toContain(
				"already has an A record that Alchemy did not create"
			);
			await expect(dns.remove(NAME)).rejects.toThrow("left alone");
			expect(methods()).toEqual(["GET", "GET"]);
			expect(records.get("kept")).toEqual(foreign);
		}
	});

	test("remove deletes the name's records and only those; again is a no-op", async () => {
		const { dns, methods, records } = fakeCloudflare();
		const other = ours("198.51.100.50", {
			id: "other",
			name: "ffffffffffffffffffffffff.node.example.com",
		});
		records.set("other", other);
		await dns.upsert(NAME, "198.51.100.7");
		await dns.remove(NAME);
		expect([...records.values()]).toEqual([other]);
		await dns.remove(NAME);
		expect(methods()).toEqual(["GET", "POST", "GET", "DELETE", "GET"]);
	});

	test("a record deleted by someone else meanwhile counts as removed (404 on delete)", async () => {
		const { dns, failNext, records } = fakeCloudflare();
		await dns.upsert(NAME, "198.51.100.7");
		failNext(
			(call) => call.method === "DELETE",
			404,
			JSON.stringify({
				errors: [{ code: 81_044, message: "Record does not exist." }],
				success: false,
			})
		);
		await dns.remove(NAME);
		expect(records.size).toBe(1);
	});

	test("a refused or broken answer is an error with the status, and the token is never in it", async () => {
		const cases: [number, string, string][] = [
			[
				403,
				JSON.stringify({
					errors: [
						{ code: 10_000, message: `Authentication error for ${TOKEN}` },
					],
					success: false,
				}),
				"Cloudflare DNS GET failed (403): 10000 Authentication error for [redacted]",
			],
			[
				502,
				`<html>bad gateway, request had Bearer ${TOKEN}</html>`,
				"Cloudflare DNS GET failed (502): <html>bad gateway, request had Bearer [redacted]</html>",
			],
			// HTTP 200 with success false is a failure too.
			[
				200,
				JSON.stringify({
					errors: [{ code: 1004, message: "DNS Validation Error" }],
					success: false,
				}),
				"Cloudflare DNS GET failed (200): 1004 DNS Validation Error",
			],
		];
		for (const [status, body, message] of cases) {
			const { dns, failNext, records } = fakeCloudflare();
			failNext(() => true, status, body);
			const error = await dns
				.upsert(NAME, "198.51.100.7")
				.catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(CloudflareDnsError);
			expect((error as CloudflareDnsError).status).toBe(status);
			expect((error as Error).message).toBe(message);
			expect(String((error as Error).stack)).not.toContain(TOKEN);
			expect(records.size).toBe(0);
		}
	});

	test("a failed delete that is not a 404 fails the removal (the caller keeps the address)", async () => {
		const { dns, failNext, records } = fakeCloudflare();
		await dns.upsert(NAME, "198.51.100.7");
		failNext((call) => call.method === "DELETE", 500, "{}");
		await expect(dns.remove(NAME)).rejects.toThrow(
			"Cloudflare DNS DELETE failed (500)"
		);
		expect(records.size).toBe(1);
	});
});
