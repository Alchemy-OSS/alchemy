import type { AzureConfig } from "../../src/config-azure";
import { FakeArm as DevFakeArm } from "../../src/dev/fake-arm";

/**
 * Azure faked at the HTTP boundary for the tests: the dev fake
 * (src/dev/fake-arm.ts) on Azure's own hosts, for the test service
 * principal and resource group ({@link testAzureConfig}).
 */

export const TEST_SUBSCRIPTION = "00000000-0000-4000-8000-000000000001";
export const TEST_GROUP = "alchemy-nodes";
const GROUP_PATH = `/subscriptions/${TEST_SUBSCRIPTION}/resourceGroups/${TEST_GROUP}`;

export function testAzureConfig(
	overrides: Partial<AzureConfig> = {}
): AzureConfig {
	const location = overrides.location ?? "southeastasia";
	const subnetId =
		overrides.subnetId ??
		`${GROUP_PATH}/providers/Microsoft.Network/virtualNetworks/alchemy-vnet/subnets/nodes`;
	return {
		agentBundleSha256: "b".repeat(64),
		agentBundleUrl: "https://downloads.example.com/agent/agent.js",
		clientId: "00000000-0000-4000-8000-000000000002",
		clientSecret: "test-client-secret-not-real",
		devArmUrl: null,
		image: {
			offer: "ubuntu-24_04-lts",
			publisher: "Canonical",
			sku: "server",
			version: "latest",
		},
		imageArm64: {
			offer: "ubuntu-24_04-lts",
			publisher: "Canonical",
			sku: "server-arm64",
			version: "latest",
		},
		location,
		nodeInboundSources: ["10.20.0.0/24"],
		nodePublicIp: true,
		regions: new Map([[location, subnetId]]),
		resourceGroup: TEST_GROUP,
		sizes: ["Standard_B2ats_v2", "Standard_B2s"],
		subnetId,
		subscriptionId: TEST_SUBSCRIPTION,
		tenantId: "00000000-0000-4000-8000-000000000003",
		vmSize: "Standard_B2ats_v2",
		...overrides,
	};
}

/** The fake Azure of one test, for the test config unless another is given. */
export class FakeArm extends DevFakeArm {
	constructor(config: AzureConfig = testAzureConfig()) {
		super(config);
	}
}
