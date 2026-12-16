import { describe, expect, test } from "bun:test";
import type { ServerInbound } from "@alchemy/shared/admin-servers";
import type { ProvisionAction } from "@alchemy/shared/api";

import type { AzureConfig } from "../src/config-azure";
import { AzureVms } from "../src/nodes/azure-vm";
import { HetznerNodes } from "../src/nodes/hetzner-nodes";
import { AzureDriver } from "../src/provisioner/drivers/azure";
import { HetznerGameDriver } from "../src/provisioner/drivers/hetzner-game";
import type {
	DriverContext,
	DriverServer,
} from "../src/provisioner/drivers/types";
import { staticAgentBundle } from "../src/services/agent-bundle-host";
import {
	FakeArm,
	nodeNsgAzureConfig,
	testAzureConfig,
} from "./helpers/fake-arm";
import { FakeHetzner } from "./helpers/fake-hetzner";

/**
 * A complimentary server closed to players: no inbound rule at the cloud
 * (the mail denies stay), and a network job opens and closes it on the same
 * VM, also when nodes have no security group of their own.
 */

const SERVER_ID = "65f0000000000000000000dd";
const NSG = `alch-gs-${SERVER_ID}-nsg`;
const NIC = `alch-gs-${SERVER_ID}-nic`;

const context = (
	action: ProvisionAction,
	pick: {
		inbound?: ServerInbound;
		provider: string;
		region: string;
		size: string;
	},
	scope: "network" | null = null,
	extra: Partial<DriverServer> = {}
) => {
	const lines: string[] = [];
	const ctx: DriverContext = {
		action,
		agentToken: `tok_${action}_0123456789`,
		log: (line) => lines.push(line),
		scope,
		server: {
			_id: { toString: () => SERVER_ID },
			complimentary: { createdAt: new Date(), createdBy: "ops", ...pick },
			desiredState: "running",
			extraPorts: [],
			gameId: "tf2",
			planId: "ember",
			sftpEnabled: false,
			slug: "bots",
			status: "active",
			trial: false,
			...extra,
		} as unknown as DriverServer,
		signal: new AbortController().signal,
		updateServer: () => Promise.resolve(),
		waitForAgent: () => Promise.resolve(true),
	};
	return { ctx, lines };
};

function azureWorld(config: AzureConfig) {
	const arm = new FakeArm(config);
	const driver = new AzureDriver({
		agentConnectTimeoutMs: 1000,
		azure: config,
		controlPlaneUrl: "https://api.example.com",
		sshKeys: null,
		startsPaused: false,
		vms: new AzureVms(arm.client(), config),
	});
	const run = async (
		action: ProvisionAction,
		inbound?: ServerInbound,
		scope: "network" | null = null
	) => {
		const { ctx, lines } = context(
			action,
			{
				inbound,
				provider: "azure",
				region: config.location,
				size: "Standard_B2als_v2",
			},
			scope
		);
		await driver.run(ctx);
		return lines.join("\n");
	};
	const rules = (direction: "Inbound" | "Outbound") =>
		(
			(arm.resource(NSG)?.properties?.securityRules ?? []) as {
				properties: {
					access: string;
					direction: string;
					priority: number;
					sourceAddressPrefix: string;
				};
			}[]
		).filter((rule) => rule.properties.direction === direction);
	const allowed = () =>
		rules("Inbound").filter((rule) => rule.properties.access === "Allow");
	/** The last rule shuts out the machines of the virtual network. */
	const vnetDenied = () =>
		rules("Inbound").some(
			({ properties }) =>
				properties.access === "Deny" &&
				properties.priority === 4096 &&
				properties.sourceAddressPrefix === "VirtualNetwork"
		);
	const attached = () =>
		(
			arm.resource(NIC)?.properties?.networkSecurityGroup as
				| { id?: string }
				| undefined
		)?.id;
	return { allowed, arm, attached, rules, run, vnetDenied };
}

describe("Azure: player ports of a complimentary server", () => {
	for (const [mode, config] of [
		["node", nodeNsgAzureConfig],
		["subnet", testAzureConfig],
	] as const) {
		test(`AZURE_NODE_NSG=${mode}: created closed, opened and closed on the same VM`, async () => {
			const { allowed, arm, attached, rules, run, vnetDenied } = azureWorld(
				config()
			);
			expect(await run("deploy", "closed")).toContain("no open ports");
			expect(allowed()).toEqual([]);
			expect(vnetDenied()).toBe(true);
			expect(rules("Outbound").length).toBeGreaterThan(0);
			expect(attached()).toContain(NSG);

			const before = arm.calls.length;
			await run("redeploy", "open", "network");
			expect(allowed().length).toBeGreaterThan(0);
			expect(vnetDenied()).toBe(true);
			expect(rules("Outbound").length).toBeGreaterThan(0);
			expect(await run("redeploy", "closed", "network")).toContain(
				"no open ports"
			);
			expect(allowed()).toEqual([]);
			// Only the rules were written: no VM, disk or NIC.
			const writes = arm
				.log()
				.slice(before)
				.filter((l) => !l.startsWith("GET"));
			expect(writes).toEqual([`PUT nsg ${NSG}`, `PUT nsg ${NSG}`]);
		});
	}

	test("subnet mode: a server created open gets its own group when it closes", async () => {
		const { allowed, arm, attached, run, vnetDenied } = azureWorld(
			testAzureConfig()
		);
		await run("deploy");
		expect(arm.resource(NSG)).toBeUndefined();
		const before = arm.calls.length;
		await run("redeploy", "closed", "network");
		expect(allowed()).toEqual([]);
		expect(vnetDenied()).toBe(true);
		expect(attached()).toContain(NSG);
		const nic = arm.resource(NIC);
		expect(JSON.stringify(nic)).toContain("publicIPAddresses");
		expect(
			arm
				.log()
				.slice(before)
				.filter((line) => line.includes("vm") && !line.startsWith("GET"))
		).toEqual([]);
		await run("destroy", "closed");
		expect(arm.resources.size).toBe(0);
	});

	test("a wake keeps a closed server closed", async () => {
		const { allowed, run } = azureWorld(nodeNsgAzureConfig());
		await run("deploy", "closed");
		await run("hibernate", "closed");
		await run("wake", "closed");
		expect(allowed()).toEqual([]);
	});
});

test("Hetzner: a closed server's Firewall has no player port", async () => {
	const hetzner = new FakeHetzner();
	const driver = new HetznerGameDriver({
		agentConnectTimeoutMs: 1000,
		bundle: staticAgentBundle({
			sha256: "d".repeat(64),
			url: "https://api.example.com/agent-bundle/dddd.js",
		}),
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
		startsPaused: false,
	});
	const pick = { provider: "hetzner", region: "fsn1", size: "cpx32" };
	const rules = () => [...hetzner.firewalls.values()].flatMap((f) => f.rules);
	const closed = { ...pick, inbound: "closed" as const };
	const result = await driver.run(context("deploy", closed).ctx);
	expect(result.inbound).toBe("closed");
	expect(rules()).toEqual([]);
	const open = { ...pick, inbound: "open" as const };
	const extra = { hetzner: result.hetzner } as Partial<DriverServer>;
	const opened = await driver.run(
		context("redeploy", open, "network", extra).ctx
	);
	expect(opened.inbound).toBe("open");
	expect(rules().length).toBeGreaterThan(0);
	// Meant to sleep but still up: it is reachable, so its ports close too.
	const asleep = { ...extra, desiredState: "hibernated" as const };
	await driver.run(context("redeploy", closed, "network", asleep).ctx);
	expect(rules()).toEqual([]);
});
