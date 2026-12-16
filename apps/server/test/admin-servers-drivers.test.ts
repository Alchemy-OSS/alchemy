import { describe, expect, test } from "bun:test";
import type { ProvisionAction } from "@alchemy/shared/api";

import { AzureVms } from "../src/nodes/azure-vm";
import { HetznerNodes } from "../src/nodes/hetzner-nodes";
import { ProviderRefusal } from "../src/nodes/provider-refusal";
import {
	AdminRoutedDriver,
	serverDriverTraits,
} from "../src/provisioner/drivers/admin-router";
import { AzureDriver } from "../src/provisioner/drivers/azure";
import { HetznerGameDriver } from "../src/provisioner/drivers/hetzner-game";
import type {
	DriverContext,
	DriverResult,
	DriverServer,
	ProvisionDriver,
} from "../src/provisioner/drivers/types";
import { staticAgentBundle } from "../src/services/agent-bundle-host";
import { FakeArm, nodeNsgAzureConfig } from "./helpers/fake-arm";
import { FakeHetzner } from "./helpers/fake-hetzner";

/**
 * Complimentary servers on their own clouds: the Hetzner game driver
 * against the Hetzner API faked at HTTP (no real server is rented), the
 * Azure driver against ARM faked at HTTP with the operator's size and
 * region, and the routing of their jobs away from PROVISIONER_DRIVER.
 */

const SERVER_ID = "65f0000000000000000000cc";
const BUNDLE = staticAgentBundle({
	sha256: "d".repeat(64),
	url: "https://api.example.com/agent-bundle/dddd.js",
});

/** A server and a job context for a driver. */
const context = (
	action: ProvisionAction,
	server: Partial<DriverServer>,
	options: { agentConnects?: boolean; scope?: "network" | null } = {}
) => {
	const lines: string[] = [];
	const updates: unknown[] = [];
	const ctx: DriverContext = {
		action,
		agentToken: `tok_${action}_0123456789`,
		log: (line) => lines.push(line),
		scope: options.scope ?? null,
		server: {
			_id: { toString: () => SERVER_ID },
			desiredState: "running",
			extraPorts: [],
			gameId: "minecraft-java",
			planId: "ember",
			sftpEnabled: false,
			slug: "comp",
			status: "provisioning",
			trial: false,
			...server,
		} as unknown as DriverServer,
		signal: new AbortController().signal,
		updateServer: (patch) => {
			updates.push(patch);
			return Promise.resolve();
		},
		waitForAgent: () => Promise.resolve(options.agentConnects ?? true),
	};
	return { ctx, lines, updates };
};

const HETZNER_PICK = {
	complimentary: {
		createdAt: new Date(),
		createdBy: "ops@example.test",
		provider: "hetzner",
		region: "fsn1",
		size: "cpx32",
	},
} as unknown as Partial<DriverServer>;

function hetznerWorld(options: { paused?: boolean } = {}) {
	const hetzner = new FakeHetzner();
	const driver = new HetznerGameDriver({
		agentConnectTimeoutMs: 1000,
		bundle: BUNDLE,
		cloud: new HetznerNodes({
			client: {
				baseUrl: "https://hetzner.invalid/v1",
				fetch: hetzner.fetch,
				token: "hetzner-token-not-real",
			},
			sleep: () => Promise.resolve(),
		}),
		controlPlaneUrl: "https://api.example.com",
		image: "ubuntu-24.04",
		sshKeys: null,
		startsPaused: options.paused ?? false,
	});
	return { driver, hetzner };
}

/** The pick plus the Hetzner ids a driver returned. */
const withHetzner = (hetzner: unknown) =>
	({ ...HETZNER_PICK, hetzner }) as unknown as Partial<DriverServer>;

const only = <T>(map: Map<number, T>): T => {
	expect(map.size).toBe(1);
	return [...map.values()][0] as T;
};

describe("complimentary servers: the Hetzner driver (API mocked)", () => {
	test("deploy: the chosen type and location, game ports open, the job's token", async () => {
		const { driver, hetzner } = hetznerWorld();
		const { ctx, updates } = context("deploy", HETZNER_PICK);
		const result = await driver.run(ctx);
		const server = only(hetzner.servers);
		expect(server).toMatchObject({ location: "fsn1", serverType: "cpx32" });
		expect(server.userData).toContain("tok_deploy_0123456789");
		expect(server.userData).toContain("https://api.example.com");
		expect(server.userData).toContain("d".repeat(64));
		const volume = only(hetzner.volumes);
		expect(volume.location).toBe("fsn1");
		expect(volume.size).toBeGreaterThanOrEqual(10);
		// Players reach the game from anywhere; nothing else is open.
		const firewall = only(hetzner.firewalls);
		const rules = firewall.rules as {
			port?: string;
			source_ips?: string[];
		}[];
		expect(rules.length).toBeGreaterThan(0);
		for (const rule of rules) {
			expect(rule.source_ips).toEqual(["0.0.0.0/0"]);
			expect(rule.port).not.toBe("22");
		}
		// The IPv4 outlives the server.
		expect(only(hetzner.primaryIps).autoDelete).toBe(false);
		expect(result).toMatchObject({
			hetzner: {
				serverId: String(server.id),
				volumeId: String(volume.id),
			},
			ipv4: expect.any(String),
		});
		expect(updates.length).toBe(2);
	});

	test("hibernate deletes the server and keeps the Volume and IPv4; wake reuses them", async () => {
		const { driver, hetzner } = hetznerWorld();
		const deployed = await driver.run(context("deploy", HETZNER_PICK).ctx);
		const ip = deployed.ipv4;
		const slept = await driver.run(
			context("hibernate", withHetzner(deployed.hetzner)).ctx
		);
		expect(hetzner.servers.size).toBe(0);
		expect(hetzner.volumes.size).toBe(1);
		expect(hetzner.primaryIps.size).toBe(1);
		expect(slept.hetzner?.serverId).toBeNull();
		const { ctx } = context("wake", withHetzner(slept.hetzner));
		const woken = await driver.run(ctx);
		expect(woken.ipv4).toBe(ip);
		expect(hetzner.volumes.size).toBe(1);
		expect(only(hetzner.servers).userData).toContain("tok_wake_0123456789");
	});

	test("destroy leaves nothing at Hetzner", async () => {
		const { driver, hetzner } = hetznerWorld();
		const deployed = await driver.run(context("deploy", HETZNER_PICK).ctx);
		const gone = await driver.run(
			context("destroy", withHetzner(deployed.hetzner)).ctx
		);
		expect(gone).toMatchObject({ ipv4: null, ipv6: null });
		expect(hetzner.servers.size).toBe(0);
		expect(hetzner.volumes.size).toBe(0);
		expect(hetzner.primaryIps.size).toBe(0);
		expect(hetzner.firewalls.size).toBe(0);
	});

	test("a wake whose Volume was removed outside Alchemy gets no blank one", async () => {
		const { driver, hetzner } = hetznerWorld();
		const deployed = await driver.run(context("deploy", HETZNER_PICK).ctx);
		const slept = await driver.run(
			context("hibernate", withHetzner(deployed.hetzner)).ctx
		);
		hetzner.volumes.clear();
		const error = await driver
			.run(context("wake", withHetzner(slept.hetzner)).ctx)
			.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ProviderRefusal);
		expect(hetzner.servers.size).toBe(0);
		expect(hetzner.volumes.size).toBe(0);
	});

	test("a server exists while it sleeps on its Volume, and not once both are gone", async () => {
		const { driver, hetzner } = hetznerWorld();
		const { ctx } = context("deploy", HETZNER_PICK);
		await driver.run(ctx);
		expect(await driver.machineExists(ctx.server)).toBe(true);
		hetzner.servers.clear();
		expect(await driver.machineExists(ctx.server)).toBe(true);
		hetzner.volumes.clear();
		expect(await driver.machineExists(ctx.server)).toBe(false);
	});

	test("an agent that never connects fails the job", async () => {
		const { driver } = hetznerWorld();
		const { ctx } = context("deploy", HETZNER_PICK, { agentConnects: false });
		await expect(driver.run(ctx)).rejects.toThrow("never connected");
	});

	test("refuses a server that is not a Hetzner complimentary server", async () => {
		const { driver, hetzner } = hetznerWorld();
		await expect(driver.run(context("deploy", {}).ctx)).rejects.toThrow(
			"not a Hetzner admin server"
		);
		expect(hetzner.requests).toHaveLength(0);
	});
});

describe("complimentary servers: the Azure driver (ARM mocked)", () => {
	test("deploy creates the chosen size in the chosen region with the served bundle", async () => {
		const config = nodeNsgAzureConfig();
		const arm = new FakeArm(config);
		const driver = new AzureDriver({
			agentConnectTimeoutMs: 1000,
			azure: { ...config, agentBundleSha256: null, agentBundleUrl: null },
			bundle: BUNDLE,
			controlPlaneUrl: "https://api.example.com",
			sshKeys: null,
			startsPaused: false,
			vms: new AzureVms(arm.client(), config),
		});
		const { ctx, lines } = context("deploy", {
			complimentary: {
				createdAt: new Date(),
				createdBy: "ops@example.test",
				provider: "azure",
				region: config.location,
				size: "Standard_B2als_v2",
			},
		} as unknown as Partial<DriverServer>);
		await driver.run(ctx);
		const vm = arm.resource(`alch-gs-${SERVER_ID}-vm`);
		expect(vm?.location).toBe(config.location);
		expect(
			(vm?.properties?.hardwareProfile as { vmSize?: string } | undefined)
				?.vmSize
		).toBe("Standard_B2als_v2");
		// The first boot fetches the bundle this API serves and checks its hash.
		const customData = Buffer.from(
			String(
				(vm?.properties?.osProfile as { customData?: string } | undefined)
					?.customData
			),
			"base64"
		).toString("utf8");
		expect(customData).toContain("d".repeat(64));
		expect(customData).toContain("https://api.example.com/agent-bundle/");
		// The agent's env carries this job's token.
		expect(
			Buffer.from(String(vm?.properties?.userData), "base64").toString("utf8")
		).toContain("tok_deploy_0123456789");
		expect(lines.join("\n")).toContain("Standard_B2als_v2");
	});
});

/** A driver that records the servers it ran. */
class Recorder implements ProvisionDriver {
	readonly ran: string[] = [];
	readonly name: ProvisionDriver["name"];
	readonly networkJobsRedeployAgent: boolean;
	constructor(name: ProvisionDriver["name"], redeploys: boolean) {
		this.name = name;
		this.networkJobsRedeployAgent = redeploys;
	}
	run(ctx: DriverContext): Promise<DriverResult> {
		this.ran.push(ctx.server.slug);
		return Promise.resolve({});
	}
}

describe("complimentary servers: routing", () => {
	const platform = new Recorder("local", true);
	const azure = new Recorder("azure", false);
	const routed = new AdminRoutedDriver(platform, { azure });
	const pick = (provider: string) =>
		({ complimentary: { provider } }) as unknown as DriverServer;

	test("platform servers keep PROVISIONER_DRIVER; complimentary ones go to their cloud", async () => {
		await routed.run(context("deploy", { slug: "paid" }).ctx);
		await routed.run(context("deploy", { ...pick("azure"), slug: "free" }).ctx);
		expect(platform.ran).toEqual(["paid"]);
		expect(azure.ran).toEqual(["free"]);
		expect(routed.name).toBe("local");
	});

	test("a provider this API has no config for fails the job, never the platform", async () => {
		await expect(
			routed.run(context("deploy", { ...pick("hetzner"), slug: "x" }).ctx)
		).rejects.toThrow("no hetzner configuration");
		expect(platform.ran).not.toContain("x");
	});

	test("whether a machine exists is asked of the server's own cloud only", async () => {
		const asked = Object.assign(new Recorder("azure", false), {
			machineExists: () => Promise.resolve(false),
		});
		const driver = new AdminRoutedDriver(platform, { azure: asked });
		expect(await driver.machineExists(pick("azure"))).toBe(false);
		// Unconfigured, or a platform driver that cannot tell: unknown.
		expect(await driver.machineExists(pick("hetzner"))).toBeNull();
		expect(await driver.machineExists({} as DriverServer)).toBeNull();
	});

	test("network jobs follow the complimentary driver's traits", () => {
		expect(
			serverDriverTraits(routed, pick("azure")).networkJobsRedeployAgent
		).toBe(false);
		expect(
			serverDriverTraits(routed, {} as DriverServer).networkJobsRedeployAgent
		).toBe(true);
	});
});
