import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { parseAzureConfig } from "../src/config-azure";
import { createArmClient } from "../src/nodes/arm-client";
import { AzureNodeProvider } from "../src/nodes/azure-node-provider";
import { AzureVms } from "../src/nodes/azure-vm";
import type { ProviderNode } from "../src/nodes/node-provider";
import { waitFor } from "./helpers/wait";

/**
 * One real node on Azure, created and deleted through the same provider
 * the node API uses: create (NSG, IP, NIC, VM with the agent's
 * cloud-init), stop, deallocate, start, delete, and then nothing of it
 * left in the resource group. It costs money, so it runs only on purpose
 * (`bun run live:azure` in apps/server; not a `*.test.ts` file, so no
 * suite or gate runs it):
 *
 *   AZURE_LIVE_TEST=1 plus every required AZURE_* variable (the service
 *   principal of Infra's resource group), optionally AZURE_LIVE_TEST_SIZE
 *   (default AZURE_VM_SIZE; it must be allowed by AZURE_VM_SIZES) and
 *   AZURE_LIVE_TEST_REGION (default AZURE_LOCATION; one of AZURE_REGIONS).
 *
 * It prints how long the create and the delete took, never an address or
 * a credential. Without the env it is skipped with the reason.
 */

const LIVE = process.env.AZURE_LIVE_TEST === "1";
const azure = LIVE ? parseAzureConfig(process.env) : null;
let skipReason: string | null = null;
if (!LIVE) {
	skipReason = "AZURE_LIVE_TEST=1 is not set";
} else if (!azure) {
	skipReason = "AZURE_LIVE_TEST=1 but no AZURE_* variables are set";
}
if (skipReason) {
	process.stdout.write(
		`[azure-live] real Azure create and delete NOT run: ${skipReason}\n`
	);
}

const RESOURCES_API_VERSION = "2021-04-01";
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const seconds = (since: number) => ((Date.now() - since) / 1000).toFixed(0);

describe.skipIf(skipReason !== null)("Azure live: one real node", () => {
	test(
		"create, stop, deallocate, start and delete leave nothing in the group",
		async () => {
			const config = azure as NonNullable<typeof azure>;
			const arm = createArmClient({
				clientId: config.clientId,
				clientSecret: config.clientSecret,
				tenantId: config.tenantId,
			});
			const vms = new AzureVms(arm, config);
			const provider = new AzureNodeProvider({
				azure: config,
				// The agent dials nowhere real: this test checks the cloud side.
				controlPlaneUrl: "https://control-plane.invalid",
				sshKeys: null,
				vms,
			});
			const placement = provider.placement(
				process.env.AZURE_LIVE_TEST_SIZE?.trim() || undefined,
				process.env.AZURE_LIVE_TEST_REGION?.trim() || undefined
			);
			const node: ProviderNode = {
				https: null,
				id: randomBytes(12).toString("hex"),
				kind: "ryu_node",
				ports: [{ port: 8443, protocol: "tcp" }],
				...placement,
				tags: { "live-test": "1" },
			};
			const log = (line: string) =>
				process.stdout.write(`[azure-live] ${line}\n`);
			log(`node ${node.id}, size ${node.size}, region ${node.region}`);
			try {
				const started = Date.now();
				const { ipv4 } = await provider.create(node, {
					agentToken: randomBytes(32).toString("base64url"),
				});
				log(`create took ${seconds(started)} s`);
				expect(ipv4 ?? "").toMatch(IPV4);
				expect(await vms.powerState(node)).toBe("running");
				await vms.stop(node);
				expect(await vms.powerState(node)).toBe("stopped");
				// The node API's stop and start (N-2): deallocate, then a fresh token.
				await provider.stop(node);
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
				log(`delete took ${seconds(deleting)} s`);
			}
			const group = `/subscriptions/${config.subscriptionId}/resourceGroups/${config.resourceGroup}`;
			const left = async () =>
				(
					await arm.call<{ value?: { type?: string }[] }>({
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
				intervalMs: 15_000,
				message: "no resource of the node left in the group",
				timeoutMs: 10 * 60_000,
			});
			expect(await vms.exists(node)).toBe(false);
		},
		45 * 60_000
	);
});
