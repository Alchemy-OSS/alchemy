import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { GameServerHost } from "@alchemy/db/models/game-server-host";
import type { SshRunInput } from "@alchemy/infra/ssh-run";
import type { ProvisionAction } from "@alchemy/shared/api";
import { paidOvhVps } from "@alchemy/shared/paid-hosts";

import { queueFirstDeploy } from "../src/billing/first-payment";
import type { PaymentEvent } from "../src/billing/payment-binding";
import {
	parsePaidHetznerConfig,
	parsePaidOvhConfig,
} from "../src/config-paid-hosts";
import { OVH_VPS_DELIVERY_TIMEOUT_MS } from "../src/provisioner/drivers/ovh-vps";
import type {
	DriverContext,
	DriverServer,
	ProvisionDriver,
} from "../src/provisioner/drivers/types";
import type { JobQueue } from "../src/provisioner/queue";
import { staticAgentBundle } from "../src/services/agent-bundle-host";
import {
	hostRenewsFor,
	type PaidHostsConfig,
	paidHostsFor,
	placeHostFor,
	withPaidHosts,
} from "../src/services/paid-host-wiring";
import type { ServerStore } from "../src/services/server-store";
import { FakeHetzner } from "./helpers/fake-hetzner";
import {
	FAKE_OVH_VPS_KEYS,
	FAKE_OVH_VPS_URL,
	FakeOvhVps,
} from "./helpers/fake-ovh-vps";

/**
 * Issue #116: paid always-on servers on a monthly OVH VPS, against the OVH
 * API faked at HTTP and a fake SSH (no real VPS is ever ordered, no real
 * key exists). A VPS is ordered only by the deploy a cleared payment
 * queues, once per paid order; no stock falls back; a slow delivery fails
 * the job and the next one resumes without a second order; a cancel or a
 * lapse ends the VPS with its paid month; without keys it is all off.
 */

const SERVER_ID = "65f0000000000000000000ee";
const AGENT_URL = "https://api.example.com";
const BUNDLE = staticAgentBundle({
	sha256: "e".repeat(64),
	url: `${AGENT_URL}/agent-bundle/eeee.js`,
});
const PAYMENT = {
	checkoutId: "chk_1",
	currentPeriodEnd: null,
	customerId: "cus_1",
	productId: "prod_1",
	serverId: SERVER_ID,
	subscriptionId: "sub_1",
} as PaymentEvent;
/** A throwaway key made for this run only. */
const TEST_SSH_KEY = generateKeyPairSync("rsa", {
	modulusLength: 2048,
	privateKeyEncoding: { format: "pem", type: "pkcs1" },
	publicKeyEncoding: { format: "pem", type: "spki" },
}).privateKey;
const OVH_ENV = {
	PAID_OVH_APPLICATION_KEY: FAKE_OVH_VPS_KEYS.applicationKey,
	PAID_OVH_APPLICATION_SECRET: FAKE_OVH_VPS_KEYS.applicationSecret,
	PAID_OVH_CONSUMER_KEY: FAKE_OVH_VPS_KEYS.consumerKey,
	PAID_OVH_SSH_KEY: Buffer.from(TEST_SSH_KEY).toString("base64"),
};
const SSH_OK = { exitCode: 0, hostKey: "host-key-1", output: "" };
const HETZNER_ENV = { PAID_HETZNER_TOKEN: "paid-hetzner-token-not-real" };

type Doc = Record<string, unknown> & DriverServer;

const paidServer = (overrides: Record<string, unknown> = {}): Doc =>
	({
		_id: { toString: () => SERVER_ID },
		billing: { mode: "subscription", subscriptionId: "sub_1" },
		desiredState: "running",
		extraPorts: [],
		gameId: "minecraft-java",
		hetzner: null,
		host: null,
		location: "sin",
		planId: "spark",
		sftpEnabled: false,
		slug: "paid",
		status: "pending_payment",
		trial: null,
		...overrides,
	}) as unknown as Doc;

function world(env: Record<string, string> = OVH_ENV) {
	let now = 1_700_000_100_000;
	const ovh = new FakeOvhVps(() => now);
	const hetzner = new FakeHetzner();
	const clock = {
		now: () => now,
		sleep: (ms: number) => {
			now += ms;
			return Promise.resolve();
		},
	};
	const ssh: SshRunInput[] = [];
	const config: PaidHostsConfig & { sshKeys: null; startsPaused: boolean } = {
		adminServers: { agentApiUrl: AGENT_URL },
		paidHetzner: parsePaidHetznerConfig(env),
		paidOvh: parsePaidOvhConfig(env),
		sshKeys: null,
		startsPaused: false,
	};
	const hosts = paidHostsFor(config, {
		baseUrl: "https://hetzner.invalid/v1",
		fetch: hetzner.fetch,
		ovh: {
			baseUrl: FAKE_OVH_VPS_URL,
			clock,
			fetch: ovh.fetch,
			now: () => now,
			ssh: (input) => {
				ssh.push(input);
				return Promise.resolve(SSH_OK);
			},
		},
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
		agentApiUrl: AGENT_URL,
		bundle: BUNDLE,
	});
	return { driver, hetzner, hosts, ovh, platform, platformJobs, ssh };
}
type World = ReturnType<typeof world>;

/** The payment webhook's part (delivered twice, as Polar may). */
async function pay(hosts: World["hosts"], doc: Doc) {
	const enqueued: string[] = [];
	const deps = {
		logActivity: () => Promise.resolve(),
		placeHost: placeHostFor(hosts),
		queue: {
			enqueue: (_id: string, action: string) => {
				enqueued.push(action);
				return Promise.resolve();
			},
		} as unknown as JobQueue,
		store: {
			update: (_id: string, update: { $set: object }, filter: object) => {
				const want = (filter as { status?: string }).status;
				if (want && doc.status !== want) {
					return Promise.resolve(null);
				}
				Object.assign(doc, update.$set);
				return Promise.resolve(doc);
			},
		} as unknown as ServerStore,
	};
	const server = doc as unknown as GameServerDoc;
	await queueFirstDeploy(deps, server, PAYMENT);
	await queueFirstDeploy(deps, server, PAYMENT);
	return enqueued;
}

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

const host = (doc: Doc) => doc.host as GameServerHost;
const onlyVps = (ovh: FakeOvhVps) => {
	expect(ovh.vps.size).toBe(1);
	return [...ovh.vps.values()][0];
};

describe("paid OVH VPS: payment first, one VPS per paid order", () => {
	test("payment not cleared, or not placeable: no order, no OVH request", async () => {
		const { driver, hosts, ovh, platformJobs } = world();
		await job(driver, paidServer(), "deploy").run();
		expect(platformJobs).toEqual(["deploy"]);
		for (const overrides of [
			{ billing: { mode: "usage", subscriptionId: "sub_1" } },
			{ trial: { endsAt: new Date() } },
			{ capacityTier: "value" },
		]) {
			const doc = paidServer(overrides);
			expect(await pay(hosts, doc)).toEqual(["deploy"]);
			expect(doc.host).toBeNull();
		}
		expect(ovh.requests).toEqual([]);
	});

	test("payment cleared outside the EU: one order of the plan's model, installed over SSH", async () => {
		const { driver, hosts, ovh, ssh } = world();
		const doc = paidServer();
		expect(await pay(hosts, doc)).toEqual(["deploy"]);
		expect(doc.host).toMatchObject({ location: "SGP", provider: "ovh-vps" });
		// Placing reads stock only.
		expect(ovh.requests.filter((r) => r.method !== "GET")).toEqual([]);
		await job(driver, doc, "deploy").run();
		expect(ovh.checkouts()).toBe(1);
		const vps = onlyVps(ovh);
		expect(vps).toMatchObject({
			datacenter: "SGP",
			deleteAtExpiration: false,
			disks: ["option-additional-disk-2027-100g"],
			planCode: "vps-2027-model1",
			rebuilds: 1,
		});
		expect(vps?.publicSshKey).toStartWith("ssh-rsa ");
		expect(ssh).toHaveLength(1);
		expect(ssh[0]).toMatchObject({
			expectedHostKey: null,
			host: "203.0.113.40",
		});
		expect(ssh[0]?.script).toContain("tok_deploy_0123456789");
		expect(ssh[0]?.script).toContain("alchemy-data");
		expect(doc).toMatchObject({ ipv4: "203.0.113.40", ipv6: "2001:db8::40" });
		expect(host(doc).ovhVps).toMatchObject({
			hostKey: "host-key-1",
			installed: true,
		});
		// A retried deploy, a wake: no second order, no second rebuild, the pinned key.
		await job(driver, doc, "deploy").run();
		await job(driver, doc, "wake").run();
		expect(ovh.checkouts()).toBe(1);
		expect(onlyVps(ovh)?.rebuilds).toBe(1);
		expect(ssh[2]).toMatchObject({ expectedHostKey: "host-key-1" });
		expect(ssh[2]?.script).toContain("tok_wake_0123456789");
		expect(ssh[2]?.script).not.toContain("mkfs");
	});

	test("each plan gets its VPS model; Extra Large and dedicated CPU have none", () => {
		const model = (planId: string) => {
			const vps = paidOvhVps(planId);
			return vps ? [vps.model.planCode, Boolean(vps.extraDisk)] : null;
		};
		expect(model("spark")).toEqual(["vps-2027-model1", true]);
		expect(model("ember")).toEqual(["vps-2027-model2", true]);
		expect(model("blaze")).toEqual(["vps-2027-model4", false]);
		expect(model("colossus")).toBeNull();
		expect(model("inferno")).toBeNull();
	});
});

describe("paid OVH VPS: stock and fallbacks", () => {
	test("nearest datacenter sold out: the next one; sold out everywhere: the platform", async () => {
		const { driver, hosts, ovh, platformJobs } = world();
		ovh.soldOut.add("vps-2027-model1@SGP");
		const next = paidServer();
		await pay(hosts, next);
		expect(next.host).toMatchObject({ location: "SYD" });
		ovh.soldOut.add("vps-2027-model2@SGP").add("vps-2027-model2@SYD");
		const none = paidServer({ planId: "ember" });
		await pay(hosts, none);
		expect(none.host).toBeNull();
		await job(driver, none, "deploy").run();
		expect(platformJobs).toEqual(["deploy"]);
		expect(ovh.checkouts()).toBe(0);
	});

	test("stock gone between payment and order: nothing bought there, the next datacenter", async () => {
		const { driver, hosts, ovh } = world();
		const doc = paidServer();
		await pay(hosts, doc);
		ovh.staleStock = true;
		ovh.soldOut.add("vps-2027-model1@SGP");
		const { lines, run } = job(driver, doc, "deploy");
		await run();
		expect(lines.join("\n")).toContain("no stock in SGP");
		expect(doc.host).toMatchObject({ location: "SYD", provider: "ovh-vps" });
		expect(ovh.checkouts()).toBe(1);
		expect(onlyVps(ovh)?.datacenter).toBe("SYD");
	});

	test("EU with Hetzner sold out at payment: an OVH VPS in the nearest EU datacenter", async () => {
		const { driver, hetzner, hosts, ovh } = world({
			...HETZNER_ENV,
			...OVH_ENV,
		});
		for (const location of ["fsn1", "nbg1", "hel1"]) {
			hetzner.soldOut.add(`cx23@${location}`);
		}
		const doc = paidServer({ location: "hel1" });
		await pay(hosts, doc);
		expect(doc.host).toMatchObject({ location: "DE", provider: "ovh-vps" });
		await job(driver, doc, "deploy").run();
		expect(onlyVps(ovh)?.datacenter).toBe("DE");
		expect(hetzner.servers.size).toBe(0);
	});

	test("EU with Hetzner in stock at payment but not at create: cleaned up, then OVH", async () => {
		const { driver, hetzner, hosts, ovh } = world({
			...HETZNER_ENV,
			...OVH_ENV,
		});
		const doc = paidServer({ location: "hel1" });
		await pay(hosts, doc);
		expect(host(doc).provider).toBe("hetzner-cloud");
		hetzner.staleStock = true;
		for (const location of ["fsn1", "nbg1", "hel1"]) {
			hetzner.soldOut.add(`cx23@${location}`);
		}
		await job(driver, doc, "deploy").run();
		expect(doc.host).toMatchObject({ location: "DE", provider: "ovh-vps" });
		expect(ovh.checkouts()).toBe(1);
		expect(hetzner.servers.size + hetzner.volumes.size).toBe(0);
	});
});

describe("paid OVH VPS: delivery", () => {
	test("not delivered in time: the job fails, the next one resumes the same order", async () => {
		const { driver, hosts, ovh, ssh } = world();
		const doc = paidServer();
		await pay(hosts, doc);
		ovh.deliveryReads = 1_000_000;
		await expect(job(driver, doc, "deploy").run()).rejects.toThrow(
			"not delivered yet"
		);
		const reads = ovh.requests.filter((r) => r.path.endsWith("/status")).length;
		// Polled every 15 s for the whole hour, then given up.
		expect(reads).toBe(OVH_VPS_DELIVERY_TIMEOUT_MS / 15_000 + 1);
		expect(host(doc).ovhVps).toMatchObject({ serviceName: null });
		expect(ssh).toEqual([]);
		ovh.deliveryReads = 0;
		await job(driver, doc, "deploy").run();
		expect(ovh.checkouts()).toBe(1);
		expect(host(doc).ovhVps?.serviceName).toBe([...ovh.vps.keys()][0] ?? "");
		expect(ssh).toHaveLength(1);
	});

	test("a checkout with no answer is never retried; a refused one orders nothing", async () => {
		const { driver, hosts, ovh } = world();
		const doc = paidServer();
		await pay(hosts, doc);
		ovh.checkoutFailure = { message: "Service unavailable", status: 503 };
		await expect(job(driver, doc, "deploy").run()).rejects.toThrow();
		await expect(job(driver, doc, "deploy").run()).rejects.toThrow(
			"no second VPS"
		);
		expect(ovh.checkouts()).toBe(1);
		const refused = paidServer();
		await pay(hosts, refused);
		ovh.checkoutFailure = { message: "No payment method", status: 403 };
		await expect(job(driver, refused, "deploy").run()).rejects.toThrow(
			"No payment method"
		);
		expect(host(refused).ovhVps).toBeNull();
		expect(ovh.vps.size).toBe(0);
	});

	test("an unpaid order is kept; a cancelled one is cleaned up and ordered again", async () => {
		const { driver, hosts, ovh } = world();
		const doc = paidServer();
		await pay(hosts, doc);
		ovh.orderStatus = "notPaid";
		await expect(job(driver, doc, "deploy").run()).rejects.toThrow("not paid");
		await expect(job(driver, doc, "deploy").run()).rejects.toThrow("not paid");
		expect(ovh.checkouts()).toBe(1);
		expect(host(doc).ovhVps?.orderId).toBeNumber();
		// OVH cancelled it: nothing was delivered, the record goes.
		ovh.orderStatus = "cancelled";
		ovh.vps.clear();
		await expect(job(driver, doc, "deploy").run()).rejects.toThrow("cancelled");
		expect(host(doc).ovhVps).toBeNull();
		ovh.orderStatus = null;
		await job(driver, doc, "deploy").run();
		expect(ovh.checkouts()).toBe(2);
		expect(onlyVps(ovh)?.deleteAtExpiration).toBe(false);
	});

	test("a delete before delivery waits for the VPS, then ends it", async () => {
		const { driver, hosts, ovh } = world();
		const doc = paidServer();
		await pay(hosts, doc);
		ovh.deliveryReads = 1_000_000;
		await expect(job(driver, doc, "deploy").run()).rejects.toThrow();
		await expect(job(driver, doc, "destroy").run()).rejects.toThrow(
			"not delivered yet"
		);
		expect(host(doc).ovhVps?.orderId).toBeNumber();
		ovh.deliveryReads = 0;
		await job(driver, doc, "destroy").run();
		expect(onlyVps(ovh)?.deleteAtExpiration).toBe(true);
		expect(host(doc).ovhVps).toBeNull();
		expect(ovh.checkouts()).toBe(1);
	});
});

describe("paid OVH VPS: end of the paid month", () => {
	test("cancel, renew, lapse, pay again, delete", async () => {
		const { driver, hosts, ovh } = world();
		const doc = paidServer();
		await pay(hosts, doc);
		await job(driver, doc, "deploy").run();
		const renews = hostRenewsFor(hosts);
		const server = doc as unknown as GameServerDoc;
		// Canceled at period end: the VPS ends with its month, even if restarted.
		await renews(server, false);
		expect(onlyVps(ovh)?.deleteAtExpiration).toBe(true);
		await job(driver, doc, "wake").run();
		expect(onlyVps(ovh)?.deleteAtExpiration).toBe(true);
		await renews(server, true);
		expect(onlyVps(ovh)?.deleteAtExpiration).toBe(false);
		// A lapse suspends and hibernates: stopped, ends with its paid month.
		Object.assign(doc, { desiredState: "hibernated", status: "suspended" });
		await job(driver, doc, "hibernate").run();
		expect(onlyVps(ovh)).toMatchObject({
			deleteAtExpiration: true,
			state: "stopped",
		});
		// Paid again before it expired: it runs and renews again.
		Object.assign(doc, { desiredState: "running", status: "queued" });
		await job(driver, doc, "wake").run();
		expect(onlyVps(ovh)).toMatchObject({
			deleteAtExpiration: false,
			state: "running",
		});
		// Deleted: the VPS ends with its month; nothing renews.
		await job(driver, doc, "destroy").run();
		expect(onlyVps(ovh)).toMatchObject({
			deleteAtExpiration: true,
			state: "stopped",
		});
		expect(host(doc).ovhVps).toBeNull();
		expect(ovh.checkouts()).toBe(1);
	});

	test("a wake of a VPS that expired is refused, never a new order", async () => {
		const { driver, hosts, ovh } = world();
		const doc = paidServer();
		await pay(hosts, doc);
		await job(driver, doc, "deploy").run();
		ovh.vps.clear();
		await expect(job(driver, doc, "wake").run()).rejects.toThrow(
			"no longer exists"
		);
		expect(ovh.checkouts()).toBe(1);
	});
});

describe("paid OVH VPS: off without keys", () => {
	test("no keys or ENABLED=0: off; a partial set or a bad key is refused", () => {
		expect(parsePaidOvhConfig({})).toBeNull();
		expect(
			parsePaidOvhConfig({ ...OVH_ENV, PAID_OVH_ENABLED: "0" })
		).toBeNull();
		expect(parsePaidOvhConfig(OVH_ENV)).toMatchObject({
			datacenters: null,
			endpoint: "eu",
			image: "Ubuntu 24.04",
			sshSources: ["0.0.0.0/0"],
			subsidiary: "FR",
		});
		const { PAID_OVH_CONSUMER_KEY: _, ...partial } = OVH_ENV;
		expect(() => parsePaidOvhConfig(partial)).toThrow();
		expect(() =>
			parsePaidOvhConfig({ ...OVH_ENV, PAID_OVH_SSH_KEY: "bm90IGEga2V5" })
		).toThrow();
		expect(() =>
			parsePaidOvhConfig({ ...OVH_ENV, PAID_OVH_DATACENTERS: "XYZ" })
		).toThrow();
	});

	test("off: the platform's driver as is, nothing placed, OVH never called", async () => {
		const off = world({});
		expect(off.hosts.placer).toBeNull();
		expect(off.driver).toBe(off.platform);
		const doc = paidServer();
		await pay(off.hosts, doc);
		expect(doc.host).toBeNull();
		await job(off.driver, doc, "deploy").run();
		expect(off.platformJobs).toEqual(["deploy"]);
		expect(off.ovh.requests).toEqual([]);
	});
});
