/**
 * Every request to Polar asks for one pinned API version. Without the
 * `Polar-Version` header Polar answers with its current version, so a Polar
 * release could change billing without a deploy here.
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { createPolarClient } from "../packages/auth/src/lib/payments";
import { PolarHttp } from "../packages/auth/src/lib/polar-http";

const ROOT = join(import.meta.dir, "..");
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
/** Code that can reach Polar on its own: an SDK client or the API's address. */
const POLAR_ACCESS = /\bnew Polar\(|\bapi\.polar\.sh/;
/** The files that may, because the tests here and their own cover the header. */
const PINNED_FILES = [
	"packages/auth/src/lib/payments.ts",
	"packages/auth/src/lib/polar-http.ts",
	// Tests only, against Polar's sandbox; `call` sends the version each time.
	"packages/e2e/src/polar/api.ts",
	"scripts/plan-addon-products.ts",
];

function polarAccessFiles(): string[] {
	const listed = spawnSync(
		"git",
		["ls-files", "--", "apps", "packages", "scripts"],
		{
			cwd: ROOT,
			encoding: "utf8",
		}
	);
	if (listed.status !== 0) {
		throw new Error(`git ls-files failed: ${listed.stderr}`);
	}
	return listed.stdout
		.split("\n")
		.filter((file) => SOURCE_FILE.test(file) && !TEST_FILE.test(file))
		.filter((file) => POLAR_ACCESS.test(readFileSync(join(ROOT, file), "utf8")))
		.sort();
}

describe("Polar API version", () => {
	test("the shared client sends the version on reads and writes", async () => {
		const requests: Request[] = [];
		const client = createPolarClient(
			{ POLAR_ACCESS_TOKEN: "test-token", POLAR_SERVER: "production" },
			(input) => {
				requests.push(input as Request);
				return Promise.resolve(new Response("{}", { status: 404 }));
			}
		);
		await Promise.allSettled([
			client.subscriptions.get({ id: "sub" }),
			client.orders.list({ limit: 1 }),
			client.checkouts.create({ products: ["prod"] }),
			client.events.ingest({ events: [] }),
		]);

		expect(requests.map((request) => request.method).sort()).toEqual([
			"GET",
			"GET",
			"POST",
			"POST",
		]);
		for (const request of requests) {
			expect(request.url).toStartWith("https://api.polar.sh/");
			expect(request.headers.get("Polar-Version")).toBe("2026-10");
			expect(request.headers.get("Authorization")).toBe("Bearer test-token");
		}
	});

	test("the credits client pins its own version", async () => {
		const requests: Request[] = [];
		const client = new PolarHttp({
			accessToken: "test-token",
			fetcher: (request) => {
				requests.push(request);
				return Promise.resolve(new Response("{}", { status: 404 }));
			},
			server: "production",
		});
		await expect(
			client.request({
				method: "GET",
				path: "/v1/customer-meters/",
				response: z.unknown(),
			})
		).rejects.toMatchObject({ statusCode: 404 });
		expect(requests).toHaveLength(1);
		expect(requests[0]?.url).toStartWith("https://api.polar.sh/");
		expect(requests[0]?.headers.get("Polar-Version")).toBe("2027-01");
		expect(requests[0]?.headers.get("Authorization")).toBe("Bearer test-token");
	});

	test("no other file reaches Polar around the pinned clients", () => {
		expect(polarAccessFiles()).toEqual(PINNED_FILES);
	});
});
