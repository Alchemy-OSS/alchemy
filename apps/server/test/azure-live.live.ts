import { describe, test } from "bun:test";

import { parseAzureConfig } from "../src/config-azure";
import { createArmClient } from "../src/nodes/arm-client";
import { runLiveNode } from "./helpers/azure-live-run";

/**
 * One real node on Azure, created and deleted through the same provider
 * the node API uses (./helpers/azure-live-run.ts): create (IP, NIC, VM with
 * the agent's cloud-init, and the node's own NSG with
 * `AZURE_NODE_NSG=node`), running, stop (deallocate), start, release, and
 * then nothing of it left in the resource group. It costs money, so it
 * runs only on purpose (`bun run live:azure` in apps/server; not a
 * `*.test.ts` file, so no suite or gate runs it):
 *
 *   AZURE_LIVE_TEST=1 plus every required AZURE_* variable (the service
 *   principal of the operator's resource group), optionally
 *   AZURE_LIVE_TEST_SIZE (default Standard_B2ats_v2, the cheapest allowed
 *   size; it must be AZURE_VM_SIZE or in AZURE_ALLOWED_VM_SIZES) and
 *   AZURE_LIVE_TEST_REGION (default AZURE_LOCATION; one of AZURE_REGIONS).
 *
 * Every call goes through the driver's own limit (nothing outside the
 * resource group is sent) and through its cost guard: with the guard's tag
 * on "stopped" the run is refused before anything is written. It prints
 * how long each step took, never an address or a credential. Without the
 * env it is skipped with the reason. The same steps run against the fake
 * ARM in azure-live-run.test.ts.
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

describe.skipIf(skipReason !== null)("Azure live: one real node", () => {
	test(
		"create, running, stop (deallocate), start and release leave nothing in the group",
		async () => {
			const config = azure as NonNullable<typeof azure>;
			await runLiveNode({
				arm: createArmClient({
					clientId: config.clientId,
					clientSecret: config.clientSecret,
					tenantId: config.tenantId,
				}),
				config,
				log: (line) => process.stdout.write(`[azure-live] ${line}\n`),
				region: process.env.AZURE_LIVE_TEST_REGION?.trim() || undefined,
				size: process.env.AZURE_LIVE_TEST_SIZE?.trim() || undefined,
			});
		},
		45 * 60_000
	);
});
