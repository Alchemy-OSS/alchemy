import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Effect } from "effect";

import { lookupZone, type ResolvedZone } from "../src/dns";

/*
 * lookupZone finds the EXISTING Hetzner DNS zone of the platform domain at
 * plan time. A wrong answer would put records in the wrong zone, so every
 * doubtful case must stop the deploy with a message that says what to fix.
 */

const TOKEN = "hcloud-test-token";
const realFetch = globalThis.fetch;
const savedToken = process.env.HCLOUD_TOKEN;

interface Asked {
	authorization: string | null;
	url: string;
}

/** Hetzner answering zone lookups from `zones` (name or id -> zone or status). */
const hetzner = (
	zones: Record<string, { id: number; name: string } | number>
) => {
	const asked: Asked[] = [];
	globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
		const url = String(input);
		asked.push({
			authorization: new Headers(init?.headers).get("authorization"),
			url,
		});
		const key = decodeURIComponent(url.split("/zones/")[1] ?? "");
		const zone = zones[key];
		if (zone === undefined) {
			return Promise.resolve(new Response("not found", { status: 404 }));
		}
		if (typeof zone === "number") {
			return Promise.resolve(
				new Response("upstream says no", { status: zone })
			);
		}
		return Promise.resolve(Response.json({ zone }));
	}) as unknown as typeof fetch;
	return asked;
};

const lookup = (
	domain: string,
	options: { token?: string; zoneIdOverride?: string } = { token: TOKEN }
): Promise<ResolvedZone> => Effect.runPromise(lookupZone(domain, options));

beforeEach(() => {
	delete process.env.HCLOUD_TOKEN;
});

afterEach(() => {
	globalThis.fetch = realFetch;
	if (savedToken === undefined) {
		delete process.env.HCLOUD_TOKEN;
	} else {
		process.env.HCLOUD_TOKEN = savedToken;
	}
});

describe("lookupZone refuses what it cannot prove", () => {
	test("no token: a zone cannot be looked up by name", async () => {
		hetzner({ "example.com": { id: 1, name: "example.com" } });
		await expect(lookup("example.com", {})).rejects.toThrow(
			'HCLOUD_TOKEN is required to look up the Hetzner DNS zone for "example.com"'
		);
	});

	test("a single-label name is not a DNS domain", async () => {
		hetzner({});
		await expect(lookup("localhost")).rejects.toThrow(
			'"localhost" is not a valid DNS domain'
		);
	});

	test("no zone at any level names every candidate it tried", async () => {
		hetzner({});
		await expect(lookup("play.example.com")).rejects.toThrow(
			'No Hetzner DNS zone found for "play.example.com" (tried play.example.com, example.com). Create the zone in Hetzner DNS first.'
		);
	});

	test("a Hetzner error answer stops the lookup with its status", async () => {
		hetzner({ "example.com": 503 });
		await expect(lookup("example.com")).rejects.toThrow(
			'Hetzner DNS zone lookup for "example.com" failed: 503 upstream says no'
		);
	});

	test("an answer without a zone id and name is refused", async () => {
		globalThis.fetch = (() =>
			Promise.resolve(
				Response.json({ zone: { id: "1" } })
			)) as unknown as typeof fetch;
		await expect(lookup("example.com")).rejects.toThrow(
			'Unexpected Hetzner zone response for "example.com"'
		);
	});

	test("a zone id override must be a number and must hold the domain", async () => {
		hetzner({ "7": { id: 7, name: "other.org" } });
		await expect(
			lookup("example.com", { token: TOKEN, zoneIdOverride: "seven" })
		).rejects.toThrow('Zone id override "seven" is not a number');
		await expect(
			lookup("example.com", { token: TOKEN, zoneIdOverride: "8" })
		).rejects.toThrow("Hetzner DNS zone 8 not found");
		await expect(
			lookup("example.com", { token: TOKEN, zoneIdOverride: "7" })
		).rejects.toThrow('Domain "example.com" is not inside zone "other.org"');
	});
});

describe("lookupZone finds the zone", () => {
	test("the most specific existing zone wins", async () => {
		hetzner({
			"example.com": { id: 1, name: "example.com" },
			"play.example.com": { id: 2, name: "play.example.com" },
		});
		expect(await lookup("play.example.com")).toEqual({
			name: "play.example.com",
			prefix: "",
			zoneId: 2,
		});
	});

	test("a subdomain of the apex zone becomes the record prefix", async () => {
		const asked = hetzner({ "example.com": { id: 1, name: "example.com" } });
		expect(await lookup(" Play.Example.COM. ")).toEqual({
			name: "example.com",
			prefix: "play",
			zoneId: 1,
		});
		expect(asked.map((call) => call.authorization)).toEqual([
			`Bearer ${TOKEN}`,
			`Bearer ${TOKEN}`,
		]);
	});

	test("the token comes from HCLOUD_TOKEN when not passed", async () => {
		process.env.HCLOUD_TOKEN = "from-env";
		const asked = hetzner({ "example.com": { id: 1, name: "example.com" } });
		expect((await lookup("example.com", {})).zoneId).toBe(1);
		expect(asked[0]?.authorization).toBe("Bearer from-env");
	});

	test("an override without a token trusts the domain as the apex, offline", async () => {
		const asked = hetzner({});
		expect(await lookup("example.com", { zoneIdOverride: "42" })).toEqual({
			name: "example.com",
			prefix: "",
			zoneId: 42,
		});
		expect(asked).toEqual([]);
	});
});
