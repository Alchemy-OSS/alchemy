import { describe, expect, test } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { ProvisionAction } from "@alchemy/shared/api";
import { paidHetznerServerType } from "@alchemy/shared/paid-hosts";

import { queueFirstDeploy } from "../src/billing/first-payment";
import type { PaymentEvent } from "../src/billing/payment-binding";
import { parsePaidHetznerConfig } from "../src/config-paid-hosts";
import { serverDriverTraits } from "../src/provisioner/drivers/admin-router";
import type {
	DriverContext,
	DriverServer,
	ProvisionDriver,
} from "../src/provisioner/drivers/types";
import type { JobQueue } from "../src/provisioner/queue";
import { staticAgentBundle } from "../src/services/agent-bundle-host";
import {
	type PaidHostsConfig,
	paidHostsFor,
	placeHostFor,
	withPaidHosts,
} from "../src/services/paid-host-wiring";
import type { ServerStore } from "../src/services/server-store";
import { FakeHetzner } from "./helpers/fake-hetzner";

/**
 * Issue #115: paid always-on EU servers on Hetzner Cloud, against the
 * Hetzner API faked at HTTP (no real server is ever rented, no real token
 * exists). The host is picked only when the payment clears, one server is
 * created per paid order, a create with no stock falls back, a lapse or a
 * delete removes what was created, and with no token it is all off.
 */

const SERVER_ID = "65f0000000000000000000dd";
const TOKEN = "paid-hetzner-token-not-real";
const AGENT_URL = "https://api.example.com";
const BUNDLE = staticAgentBundle({
	sha256: "e".repeat(64),
	url: `${AGENT_URL}/agent-bundle/eeee.js`,
});
const PAYMENT: PaymentEvent = {
	checkoutId: "chk_1",
	currentPeriodEnd: null,
	customerId: "cus_1",
	productId: "prod_1",
	serverId: SERVER_ID,
	subscriptionId: "sub_1",
} as PaymentEvent;

type Doc = Record<string, unknown> & DriverServer;

/** A paid, always-on server waiting for its first payment. */
const paidServer = (overrides: Record<string, unknown> = {}): Doc =>
	({
		_id: { toString: () => SERVER_ID },
		billing: { mode: "subscription", subscriptionId: "sub_1" },
		desiredState: "running",
		extraPorts: [],
		gameId: "minecraft-java",
		hetzner: null,
		host: null,
		location: "hel1",
		planId: "ember",
		sftpEnabled: false,
		slug: "paid",
		status: "pending_payment",
		trial: null,
		...overrides,
	}) as unknown as Doc;

/** Paid hosts on the fake, and a platform driver that records its jobs. */
function world(
	env: Record<string, string> = { PAID_HETZNER_TOKEN: TOKEN },
	agentApiUrl: string | null = AGENT_URL
) {
	const hetzner = new FakeHetzner();
	const config: PaidHostsConfig & { sshKeys: null; startsPaused: boolean } = {
		adminServers: { agentApiUrl },
		paidHetzner: parsePaidHetznerConfig(env),
		sshKeys: null,
		startsPaused: false,
	};
	const hosts = paidHostsFor(config, {
		baseUrl: "https://hetzner.invalid/v1",
		fetch: hetzner.fetch,
		sleep: () => Promise.resolve(),
	});
	const platformJobs: string[] = [];
	const platform: ProvisionDriver = {
		name: "azure",
		run: (ctx) => {
			platformJobs.push(ctx.action);
			return Promise.resolve({ ipv4: "198.51.100.7" });
		},
	};
	const driver = withPaidHosts(platform, hosts, config, {
		agentApiUrl: agentApiUrl ?? AGENT_URL,
		bundle: BUNDLE,
	});
	return { driver, hetzner, hosts, platform, platformJobs };
}

/** The payment webhook's part: the server queued with its host, once. */
async function pay(hosts: ReturnType<typeof world>["hosts"], doc: Doc) {
	const enqueued: string[] = [];
	const store = {
		update: (_id: string, update: { $set: object }, filter: object) => {
			const want = (filter as { status?: string }).status;
			if (want && doc.status !== want) {
				return Promise.resolve(null);
			}
			Object.assign(doc, update.$set);
			return Promise.resolve(doc);
		},
	} as unknown as ServerStore;
	const deps = {
		logActivity: () => Promise.resolve(),
		placeHost: placeHostFor(hosts),
		queue: {
			enqueue: (_id: string, action: string) => {
				enqueued.push(action);
				return Promise.resolve();
			},
		} as unknown as JobQueue,
		store,
	};
	const server = doc as unknown as GameServerDoc;
	const first = await queueFirstDeploy(deps, server, PAYMENT);
	// Polar delivers webhooks more than once: the second queues nothing.
	const again = await queueFirstDeploy(deps, server, PAYMENT);
	return { again, enqueued, first };
}

/** A job of the server through the routed driver; patches land on `doc`. */
function job(driver: ProvisionDriver, doc: Doc, action: ProvisionAction) {
	const lines: string[] = [];
	const ctx: DriverContext = {
		action,
		agentToken: `tok_${action}_0123456789`,
		log: (line) => lines.push(line),
		scope: null,
		server: doc,
		signal: new AbortController().signal,
		updateServer: (patch) => {
			Object.assign(doc, patch);
			return Promise.resolve();
		},
		waitForAgent: () => Promise.resolve(true),
	};
	return { lines, run: () => driver.run(ctx) };
}

const creates = (hetzner: FakeHetzner) =>
	hetzner.requests.filter(
		(request) => request.method === "POST" && request.path === "/servers"
	).length;

const nothingLeft = (hetzner: FakeHetzner) => {
	expect(hetzner.servers.size).toBe(0);
	expect(hetzner.volumes.size).toBe(0);
	expect(hetzner.primaryIps.size).toBe(0);
	expect(hetzner.firewalls.size).toBe(0);
};

describe("paid Hetzner servers: payment first", () => {
	test("payment not cleared: no host, no Hetzner request, nothing created", async () => {
		const { driver, hetzner } = world();
		const doc = paidServer();
		// Without a cleared payment there is no host; a job of such a server
		// (there is none in production) never reaches Hetzner.
		expect(doc.host).toBeNull();
		await job(driver, doc, "deploy").run();
		expect(hetzner.requests).toEqual([]);
	});

	test("a renewal or a usage-billed, trial or Value server is never placed", async () => {
		const { hosts, hetzner } = world();
		const renewal = await pay(hosts, paidServer({ status: "running" }));
		expect(renewal.first).toBe(false);
		expect(renewal.enqueued).toEqual([]);
		for (const overrides of [
			{ billing: { mode: "usage", subscriptionId: "sub_1" } },
			{ trial: { endsAt: new Date() } },
			{ capacityTier: "value" },
			{ complimentary: { provider: "azure" } },
		]) {
			const doc = paidServer(overrides);
			const paid = await pay(hosts, doc);
			expect(paid.enqueued).toEqual(["deploy"]);
			expect(doc.host).toBeNull();
		}
		expect(hetzner.requests).toEqual([]);
	});

	test("payment cleared: one deploy job and exactly one server, of the plan's CX type", async () => {
		const { driver, hetzner, hosts } = world();
		const doc = paidServer();
		const paid = await pay(hosts, doc);
		expect(paid).toEqual({ again: false, enqueued: ["deploy"], first: true });
		expect(doc.status).toBe("queued");
		expect(doc.host).toMatchObject({
			location: "hel1",
			provider: "hetzner-cloud",
		});
		// Placing reads stock only.
		expect(hetzner.requests.every((request) => request.method === "GET")).toBe(
			true
		);
		const result = await job(driver, doc, "deploy").run();
		expect(creates(hetzner)).toBe(1);
		const [server] = [...hetzner.servers.values()];
		expect(server).toMatchObject({ location: "hel1", serverType: "cx33" });
		expect(server?.userData).toContain("tok_deploy_0123456789");
		expect(result.ipv4).toBe(doc.ipv4 as string);
		// A retried deploy replaces the server: still one per paid order.
		await job(driver, doc, "deploy").run();
		expect(hetzner.servers.size).toBe(1);
		expect(hetzner.volumes.size).toBe(1);
	});

	test("each plan gets its CX type; a plan with more RAM than its type is not placed", () => {
		expect(paidHetznerServerType("spark")).toBe("cx23");
		expect(paidHetznerServerType("ember")).toBe("cx33");
		expect(paidHetznerServerType("blaze")).toBe("cx43");
		expect(paidHetznerServerType("colossus")).toBe("cx53");
		expect(paidHetznerServerType("inferno")).toBeNull();
	});

	test("Extra Large runs as CX53 in the EU; outside the EU nothing is placed", async () => {
		const { driver, hetzner, hosts } = world();
		const eu = paidServer({ location: "fsn1", planId: "colossus" });
		await pay(hosts, eu);
		await job(driver, eu, "deploy").run();
		expect([...hetzner.servers.values()][0]).toMatchObject({
			location: "fsn1",
			serverType: "cx53",
		});
		const us = paidServer({ location: "ash", planId: "colossus" });
		await pay(hosts, us);
		expect(us.host).toBeNull();
	});
});

describe("paid Hetzner servers: stock", () => {
	test("sold out everywhere at payment: the platform's cloud, no Hetzner create", async () => {
		const { driver, hetzner, hosts, platformJobs } = world();
		for (const location of ["fsn1", "nbg1", "hel1"]) {
			hetzner.soldOut.add(`cx33@${location}`);
		}
		const doc = paidServer();
		await pay(hosts, doc);
		expect(doc.host).toBeNull();
		await job(driver, doc, "deploy").run();
		expect(platformJobs).toEqual(["deploy"]);
		expect(creates(hetzner)).toBe(0);
	});

	test("sold out in the nearest location: the next EU location", async () => {
		const { hetzner, hosts } = world();
		hetzner.soldOut.add("cx33@hel1");
		const doc = paidServer();
		await pay(hosts, doc);
		expect(doc.host).toMatchObject({ location: "fsn1" });
	});

	test("stock gone between payment and create: cleaned up, then the next location", async () => {
		const { driver, hetzner, hosts } = world();
		const doc = paidServer();
		await pay(hosts, doc);
		hetzner.staleStock = true;
		hetzner.soldOut.add("cx33@hel1");
		const { lines, run } = job(driver, doc, "deploy");
		await run();
		expect(lines.join("\n")).toContain("no stock in hel1");
		expect(doc.host).toMatchObject({ location: "fsn1" });
		expect([...hetzner.servers.values()][0]).toMatchObject({
			location: "fsn1",
		});
		// The hel1 Volume of the failed create is gone; one of each is left.
		expect([...hetzner.volumes.values()].map((v) => v.location)).toEqual([
			"fsn1",
		]);
		expect(hetzner.firewalls.size).toBe(1);
	});

	test("stock gone everywhere at create: nothing left on Hetzner, the platform runs it", async () => {
		const { driver, hetzner, hosts, platformJobs } = world();
		const doc = paidServer();
		await pay(hosts, doc);
		hetzner.staleStock = true;
		for (const location of ["fsn1", "nbg1", "hel1"]) {
			hetzner.soldOut.add(`cx33@${location}`);
		}
		await job(driver, doc, "deploy").run();
		expect(platformJobs).toEqual(["deploy"]);
		expect(doc.host).toBeNull();
		nothingLeft(hetzner);
	});
});

describe("paid Hetzner servers: end of the paid period", () => {
	test("lapse (cancel at period end, revoked): the server is deleted; delete removes the rest", async () => {
		const { driver, hetzner, hosts } = world();
		const doc = paidServer();
		await pay(hosts, doc);
		await job(driver, doc, "deploy").run();
		expect(hetzner.servers.size).toBe(1);
		// A lapse suspends and hibernates: Hetzner stops billing the server.
		Object.assign(doc, { desiredState: "hibernated", status: "suspended" });
		await job(driver, doc, "hibernate").run();
		expect(hetzner.servers.size).toBe(0);
		// Unpaid grace over, or the owner deletes it: nothing stays billing.
		await job(driver, doc, "destroy").run();
		nothingLeft(hetzner);
	});

	test("hosted jobs never re-apply the agent on network changes", () => {
		const { driver } = world();
		const hosted = paidServer({
			host: {
				location: "hel1",
				placedAt: new Date(),
				provider: "hetzner-cloud",
			},
		});
		expect(serverDriverTraits(driver, hosted).networkJobsRedeployAgent).toBe(
			false
		);
	});
});

describe("paid Hetzner servers: off without a token", () => {
	test("no PAID_HETZNER_TOKEN (or HCLOUD_TOKEN only, or ENABLED=0): off", () => {
		expect(parsePaidHetznerConfig({})).toBeNull();
		expect(parsePaidHetznerConfig({ HCLOUD_TOKEN: TOKEN })).toBeNull();
		expect(
			parsePaidHetznerConfig({
				PAID_HETZNER_ENABLED: "0",
				PAID_HETZNER_TOKEN: TOKEN,
			})
		).toBeNull();
		expect(parsePaidHetznerConfig({ PAID_HETZNER_TOKEN: TOKEN })).toEqual({
			image: "ubuntu-24.04",
			locations: ["fsn1", "nbg1", "hel1"],
			token: TOKEN,
		});
		expect(() =>
			parsePaidHetznerConfig({
				PAID_HETZNER_LOCATIONS: "ash",
				PAID_HETZNER_TOKEN: TOKEN,
			})
		).toThrow();
	});

	test("off: the platform's driver as is, nothing placed, Hetzner never called", async () => {
		for (const off of [world({}), world({ PAID_HETZNER_TOKEN: TOKEN }, null)]) {
			expect(off.hosts.placer).toBeNull();
			expect(off.driver).toBe(off.platform);
			const doc = paidServer();
			const paid = await pay(off.hosts, doc);
			expect(paid.enqueued).toEqual(["deploy"]);
			expect(doc.host).toBeNull();
			await job(off.driver, doc, "deploy").run();
			expect(off.platformJobs).toEqual(["deploy"]);
			expect(off.hetzner.requests).toEqual([]);
		}
	});

	test("a host whose provider is no longer configured falls back before anything was created", async () => {
		const { hetzner, hosts, platformJobs } = world();
		const doc = paidServer();
		await pay(hosts, doc);
		// The same placement, but this API has no Hetzner driver.
		const bare = withPaidHosts(
			{
				name: "azure",
				run: (ctx) => {
					platformJobs.push(ctx.action);
					return Promise.resolve({});
				},
			},
			hosts,
			{
				adminServers: { agentApiUrl: AGENT_URL },
				paidHetzner: null,
				sshKeys: null,
				startsPaused: false,
			},
			null
		);
		await job(bare, doc, "deploy").run();
		expect(platformJobs).toEqual(["deploy"]);
		expect(doc.host).toBeNull();
		expect(creates(hetzner)).toBe(0);
	});
});
