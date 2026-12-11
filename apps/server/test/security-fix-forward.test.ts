import { describe, expect, test } from "bun:test";
import {
	cleanPlayerName,
	PlayersSnapshotSchema,
} from "@alchemy/shared/players";

import {
	AgentBundleHost,
	FAILED_BUILD_RETRY_MS,
} from "../src/services/agent-bundle-host";
import { needsFreshSession } from "../src/services/session";

/**
 * Security review fix-forward: LOW-2 (operator routes need a fresh
 * session), LOW-3 (a failed agent bundle build is not retried in a loop),
 * INFO-2 (the built bundle carries no env value of the API) and INFO-3
 * (player names lose control and bidi characters).
 */

describe("LOW-2: operator routes skip the session cookie cache", () => {
	test("every /api/admin route needs a fresh session", () => {
		for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
			expect(needsFreshSession(method, "/api/admin")).toBe(true);
			expect(needsFreshSession(method, "/api/admin/servers")).toBe(true);
			expect(needsFreshSession(method, "/api/admin/fleet/rollouts/1")).toBe(
				true
			);
		}
		expect(needsFreshSession("GET", "/api/administrator")).toBe(false);
		expect(needsFreshSession("GET", "/api/servers")).toBe(false);
	});
});

describe("LOW-3: a failed agent bundle build is remembered for 60 s", () => {
	test("callers in the window get the error without a new build", async () => {
		let now = 0;
		let builds = 0;
		let fail = true;
		const host = new AgentBundleHost({
			baseUrl: "https://api.example.com/",
			build: () => {
				builds += 1;
				return fail
					? Promise.reject(new Error("bun build failed"))
					: Promise.resolve(new Uint8Array([1, 2, 3]));
			},
			now: () => now,
		});
		await expect(host.resolve()).rejects.toThrow("bun build failed");
		await expect(host.resolve()).rejects.toThrow("bun build failed");
		expect(await host.file(`${"a".repeat(64)}.js`)).toBeNull();
		expect(builds).toBe(1);
		fail = false;
		now = FAILED_BUILD_RETRY_MS - 1;
		await expect(host.resolve()).rejects.toThrow("bun build failed");
		expect(builds).toBe(1);
		now = FAILED_BUILD_RETRY_MS;
		const ref = await host.resolve();
		expect(builds).toBe(2);
		expect(ref.url).toBe(
			`https://api.example.com/agent-bundle/${ref.sha256}.js`
		);
		// Built once from then on.
		await host.resolve();
		expect(builds).toBe(2);
	});
});

describe("INFO-2: the agent bundle carries no env value of the API", () => {
	test("canary values in process.env are absent from the built bundle", async () => {
		const canary = `canary-${crypto.randomUUID()}`;
		const names = [
			"BETTER_AUTH_SECRET",
			"DATABASE_URL",
			"POLAR_ACCESS_TOKEN",
			"ALCHEMY_TEST_CANARY",
		];
		const saved = new Map(names.map((name) => [name, process.env[name]]));
		const cache = process.env.ALCHEMY_BUNDLE_CACHE;
		try {
			for (const name of names) {
				process.env[name] = `${canary}-${name}`;
			}
			// A fresh build, not one cached before the canary was set.
			delete process.env.ALCHEMY_BUNDLE_CACHE;
			const host = new AgentBundleHost({ baseUrl: "https://api.example.com" });
			const { sha256 } = await host.resolve();
			const bytes = await host.file(`${sha256}.js`);
			expect(bytes?.length ?? 0).toBeGreaterThan(1000);
			const text = new TextDecoder().decode(bytes ?? new Uint8Array());
			expect(text).not.toContain(canary);
		} finally {
			for (const [name, value] of saved) {
				if (value === undefined) {
					delete process.env[name];
				} else {
					process.env[name] = value;
				}
			}
			if (cache !== undefined) {
				process.env.ALCHEMY_BUNDLE_CACHE = cache;
			}
		}
	}, 180_000);
});

describe("INFO-3: player names without control or bidi characters", () => {
	test("control and bidi characters are stripped before the length cut", () => {
		expect(cleanPlayerName("Ali‮ce")).toBe("Alice");
		expect(cleanPlayerName("⁦bob⁩‏")).toBe("bob");
		expect(cleanPlayerName("x\u0000y\u001B[31mz\u007F\u0085")).toBe("xy[31mz");
		expect(cleanPlayerName("tab\there\nnew")).toBe("tabherenew");
		expect(cleanPlayerName("Zoë 日本 🙂")).toBe("Zoë 日本 🙂");
		expect(cleanPlayerName(`${"‮".repeat(100)}${"a".repeat(70)}`)).toBe(
			"a".repeat(64)
		);
	});

	test("snapshots from the agent are stored and shown clean", () => {
		const parsed = PlayersSnapshotSchema.parse({
			fetchedAt: 1,
			max: 10,
			online: 1,
			players: [
				{
					durationSeconds: 5,
					name: "evil‮gnp.exe",
					pingMs: null,
					score: 0,
					steamId: null,
					userId: null,
					uuid: null,
				},
			],
			source: "a2s",
			supported: true,
		});
		expect(parsed.players[0]?.name).toBe("evilgnp.exe");
	});
});
