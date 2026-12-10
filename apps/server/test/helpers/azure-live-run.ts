import { expect } from "bun:test";
import { randomBytes } from "node:crypto";

import type { AzureConfig } from "../../src/config-azure";
import type { ArmClient } from "../../src/nodes/arm-client";
import { AzureNodeProvider } from "../../src/nodes/azure-node-provider";
import {
	azureNames,
	COMPUTE_API_VERSION,
	DISK_API_VERSION,
	NETWORK_API_VERSION,
} from "../../src/nodes/azure-resources";
import { azureGroupPath, scopedArmClient } from "../../src/nodes/azure-scope";
import { AzureVms } from "../../src/nodes/azure-vm";
import type { ProviderNode } from "../../src/nodes/node-provider";
import { waitFor } from "./wait";

/**
 * The steps of the one real Azure test (../azure-live.live.ts), as a
 * function of an ARM client: one node through the provider the node API
 * uses, from create to release, and then the proof that nothing of it is
 * left. The live file runs it against Azure; azure-live-run.test.ts runs
 * the same steps against the fake ARM, so the script is known to work
 * before it ever costs money.
 */

/** The size of the one real test (Infra, 9 Dec 2026: the cheapest allowed size). */
export const LIVE_TEST_SIZE = "Standard_B2ats_v2";
const RESOURCES_API_VERSION = "2021-04-01";
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const seconds = (since: number) => ((Date.now() - since) / 1000).toFixed(0);

export interface LiveRunOptions {
	/** The service principal's client; limited to the resource group here. */
	arm: ArmClient;
	config: AzureConfig;
	/** How long the resource group's list may take to forget the node. */
	listWait?: { intervalMs: number; timeoutMs: number };
	log: (line: string) => void;
	/** Region of the node; absent: `AZURE_LOCATION`. */
	region?: string;
	/** Size of the node; absent: {@link LIVE_TEST_SIZE}. It must be allowed by the config. */
	size?: string;
}

/** The node's resources by name: VM, OS disk, NIC, public IP, NSG. */
function resourcesOf(node: ProviderNode): [string, string][] {
	const names = azureNames(node);
	return [
		[COMPUTE_API_VERSION, `Microsoft.Compute/virtualMachines/${names.vm}`],
		[DISK_API_VERSION, `Microsoft.Compute/disks/${names.osDisk}`],
		[NETWORK_API_VERSION, `Microsoft.Network/networkInterfaces/${names.nic}`],
		[NETWORK_API_VERSION, `Microsoft.Network/publicIPAddresses/${names.ip}`],
		[
			NETWORK_API_VERSION,
			`Microsoft.Network/networkSecurityGroups/${names.nsg}`,
		],
	];
}

/**
 * Create, running, stop (deallocate), start, release, then nothing left.
 * Throws (a failed `expect`, a refusal of the cost guard, an Azure error)
 * when a step does not hold; the release runs whatever happened after the
 * create began. Returns the node id.
 */
export async function runLiveNode(options: LiveRunOptions): Promise<string> {
	const { config, log } = options;
	const group = azureGroupPath(config);
	// The same limit the driver puts on itself: nothing outside the group is sent.
	const arm = scopedArmClient(options.arm, group);
	const vms = new AzureVms(arm, config);
	const provider = new AzureNodeProvider({
		azure: config,
		// The agent dials nowhere real: this run checks the cloud side.
		controlPlaneUrl: "https://control-plane.invalid",
		sshKeys: null,
		vms,
	});
	const placement = provider.placement(
		options.size ?? LIVE_TEST_SIZE,
		options.region
	);
	const node: ProviderNode = {
		https: null,
		id: randomBytes(12).toString("hex"),
		kind: "ryu_node",
		ports: [],
		...placement,
		tags: { "live-test": "1" },
	};
	log(
		`node ${node.id}, size ${node.size}, region ${node.region}, resources alch-ryu-${node.id}-*`
	);
	// The cost guard first, so a stopped group is said plainly and nothing is written.
	await provider.admit("create");
	log(`cost guard open (tag ${config.guardTag} is not "stopped")`);
	try {
		const started = Date.now();
		const { ipv4 } = await provider.create(node, {
			agentToken: randomBytes(32).toString("base64url"),
		});
		log(`create took ${seconds(started)} s`);
		expect(ipv4 ?? "").toMatch(IPV4);
		expect(await vms.powerState(node)).toBe("running");
		// The node API's stop and start: deallocate, then a fresh token.
		const stopping = Date.now();
		await provider.stop(node);
		log(`stop (deallocate) took ${seconds(stopping)} s`);
		expect(await vms.powerState(node)).toBe("deallocated");
		const restart = Date.now();
		await provider.start(node, {
			agentToken: randomBytes(32).toString("base64url"),
		});
		log(`start from deallocated took ${seconds(restart)} s`);
		expect(await vms.powerState(node)).toBe("running");
	} finally {
		const deleting = Date.now();
		await provider.delete(node);
		log(`release (delete) took ${seconds(deleting)} s`);
	}
	for (const [apiVersion, resource] of resourcesOf(node)) {
		const found = await arm.call({
			apiVersion,
			method: "GET",
			notFoundOk: true,
			path: `${group}/providers/${resource}`,
		});
		expect(`${resource}: ${found === null ? "gone" : "LEFT"}`).toBe(
			`${resource}: gone`
		);
	}
	// And nothing tagged with its id in the resource group's own list.
	const left = async () =>
		(
			await arm.call<{ value?: { name?: string }[] }>({
				apiVersion: RESOURCES_API_VERSION,
				method: "GET",
				path: `${group}/resources`,
				query: {
					$filter: `tagName eq 'alchemy-node-id' and tagValue eq '${node.id}'`,
				},
			})
		)?.value ?? [];
	// The resource list catches up with deletes within a few minutes.
	await waitFor(async () => (await left()).length === 0, {
		intervalMs: options.listWait?.intervalMs ?? 15_000,
		message: "no resource of the node left in the group",
		timeoutMs: options.listWait?.timeoutMs ?? 10 * 60_000,
	});
	expect(await vms.exists(node)).toBe(false);
	log("nothing of the node is left in the resource group: PASSED");
	return node.id;
}
