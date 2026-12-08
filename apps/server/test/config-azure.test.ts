import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import {
	AZURE_ENV,
	assertAzureConfig,
	azureImageFor,
	DEFAULT_AZURE_IMAGE,
	DEFAULT_AZURE_IMAGE_ARM64,
	isArm64Size,
	parseAzureConfig,
} from "../src/config-azure";
import {
	assertNodeApiConfig,
	DEFAULT_NODES_PER_ACCOUNT,
	NODE_API_ENV,
	parseNodeApiConfig,
} from "../src/config-nodes";

/**
 * AZURE_* and NODE_API_* parsing: all or nothing, malformed values fail
 * the boot with the variable's name and never echo the client secret.
 */

const SECRET = "fake-secret-value-for-config-test";
const SUB = "00000000-0000-4000-8000-0000000000aa";

const fullEnv = (): Record<string, unknown> => ({
	[AZURE_ENV.agentBundleSha256]: "C".repeat(64),
	[AZURE_ENV.agentBundleUrl]: "https://downloads.example.com/agent.js",
	[AZURE_ENV.clientId]: "00000000-0000-4000-8000-0000000000bb",
	[AZURE_ENV.clientSecret]: SECRET,
	[AZURE_ENV.location]: "SouthEastAsia",
	[AZURE_ENV.resourceGroup]: "alchemy-nodes",
	[AZURE_ENV.subnetId]: `/subscriptions/${SUB}/resourceGroups/alchemy-nodes/providers/Microsoft.Network/virtualNetworks/vnet/subnets/nodes`,
	[AZURE_ENV.subscriptionId]: SUB,
	[AZURE_ENV.tenantId]: "00000000-0000-4000-8000-0000000000cc",
	[AZURE_ENV.vmSize]: "Standard_B2ats_v2",
});

const failure = (env: Record<string, unknown>) => {
	try {
		parseAzureConfig(env);
	} catch (error) {
		return String((error as Error).message);
	}
	return null;
};

describe("parseAzureConfig", () => {
	test("no AZURE_* at all: Azure is off", () => {
		expect(parseAzureConfig({})).toBe(null);
		expect(parseAzureConfig({ [AZURE_ENV.vmSize]: "  " })).toBe(null);
	});

	test("a full set is parsed, with defaults and the default size allowed", () => {
		const config = parseAzureConfig({
			...fullEnv(),
			[AZURE_ENV.sizes]: "Standard_B2s, Standard_B2ats_v2",
			[AZURE_ENV.nodeInboundSources]: "203.0.113.4, 198.51.100.0/28",
		});
		expect(config).toMatchObject({
			agentBundleSha256: "c".repeat(64),
			location: "southeastasia",
			nodeInboundSources: ["203.0.113.4", "198.51.100.0/28"],
			sizes: ["Standard_B2ats_v2", "Standard_B2s"],
			vmSize: "Standard_B2ats_v2",
		});
		expect(DEFAULT_AZURE_IMAGE).toBe(
			"Canonical:ubuntu-24_04-lts:server:latest"
		);
		expect(config?.image).toEqual({
			offer: "ubuntu-24_04-lts",
			publisher: "Canonical",
			sku: "server",
			version: "latest",
		});
		expect(parseAzureConfig(fullEnv())?.nodeInboundSources).toEqual([]);
	});

	test("Arm64 sizes boot the Arm64 image (N-8)", () => {
		const config = parseAzureConfig(fullEnv());
		if (!config) {
			throw new Error("no config");
		}
		expect(DEFAULT_AZURE_IMAGE_ARM64).toBe(
			"Canonical:ubuntu-24_04-lts:server-arm64:latest"
		);
		for (const size of [
			"Standard_B2pts_v2",
			"Standard_B2pls_v2",
			"Standard_D2ps_v5",
			"Standard_E4-2pds_v5",
			"Standard_D4pds_v6",
		]) {
			expect([size, isArm64Size(size)]).toEqual([size, true]);
			expect(azureImageFor(config, size).sku).toBe("server-arm64");
		}
		for (const size of [
			"Standard_B2ats_v2",
			"Standard_B2s",
			"Standard_D2s_v5",
			"Standard_D2as_v5",
			"Standard_F2s_v2",
		]) {
			expect([size, isArm64Size(size)]).toEqual([size, false]);
			expect(azureImageFor(config, size).sku).toBe("server");
		}
		const custom = parseAzureConfig({
			...fullEnv(),
			[AZURE_ENV.imageArm64]: "Canonical:ubuntu-24_04-lts:minimal-arm64:latest",
		});
		expect(custom?.imageArm64.sku).toBe("minimal-arm64");
		expect(failure({ ...fullEnv(), [AZURE_ENV.imageArm64]: "x:y" })).toContain(
			AZURE_ENV.imageArm64
		);
	});

	test("a partial set names what is missing and not the secret", () => {
		const message = failure({
			[AZURE_ENV.clientSecret]: SECRET,
			[AZURE_ENV.location]: "southeastasia",
		});
		expect(message).toContain("partly configured");
		expect(message).toContain(AZURE_ENV.subscriptionId);
		expect(message).not.toContain(SECRET);
	});

	test("malformed values fail with the variable's name", () => {
		const cases: [string, unknown, string][] = [
			[AZURE_ENV.tenantId, "not-a-guid", AZURE_ENV.tenantId],
			[AZURE_ENV.location, "south east", AZURE_ENV.location],
			[AZURE_ENV.subnetId, "/subnets/x", AZURE_ENV.subnetId],
			[AZURE_ENV.agentBundleUrl, "http://x.example/agent.js", "https://"],
			[AZURE_ENV.agentBundleSha256, "abc", AZURE_ENV.agentBundleSha256],
			[AZURE_ENV.sizes, "B2s", "invalid size"],
			[AZURE_ENV.image, "Canonical:ubuntu", AZURE_ENV.image],
			[AZURE_ENV.nodeInboundSources, "0.0.0.0/0", "never /0"],
			[AZURE_ENV.nodeInboundSources, "gateway.example.com", "never /0"],
		];
		for (const [name, value, expected] of cases) {
			const message = failure({ ...fullEnv(), [name]: value });
			expect(message).toContain(expected);
			expect(message).not.toContain(SECRET);
		}
	});

	test("PROVISIONER_DRIVER=azure needs Azure", () => {
		expect(() =>
			assertAzureConfig({ azure: null, provisionerDriver: "azure" })
		).toThrow("AZURE_* is required");
		expect(() =>
			assertAzureConfig({ azure: null, provisionerDriver: "local" })
		).not.toThrow();
	});
});

describe("parseNodeApiConfig", () => {
	const hash = createHash("sha256").update("key").digest("hex");

	test("unset: the node API is off", () => {
		expect(parseNodeApiConfig({})).toBe(null);
	});

	test("service=hash entries and the per-account cap", () => {
		const config = parseNodeApiConfig({
			[NODE_API_ENV.keys]: `ryu=${hash.toUpperCase()}, other=${hash}`,
		});
		expect(config?.keys).toEqual(
			new Map([
				["ryu", hash],
				["other", hash],
			])
		);
		expect(config?.maxPerAccount).toBe(DEFAULT_NODES_PER_ACCOUNT);
		expect(
			parseNodeApiConfig({
				[NODE_API_ENV.keys]: `ryu=${hash}`,
				[NODE_API_ENV.maxPerAccount]: 5,
			})?.maxPerAccount
		).toBe(5);
	});

	test("a plain key, a duplicate service or a bad cap fails the boot", () => {
		for (const keys of [
			"ryu=plain-key-not-a-hash",
			`ryu=${hash},ryu=${hash}`,
			`Ryu=${hash}`,
			hash,
		]) {
			expect(() => parseNodeApiConfig({ [NODE_API_ENV.keys]: keys })).toThrow(
				NODE_API_ENV.keys
			);
		}
		for (const max of ["0", "1.5", "many"]) {
			expect(() =>
				parseNodeApiConfig({
					[NODE_API_ENV.keys]: `ryu=${hash}`,
					[NODE_API_ENV.maxPerAccount]: max,
				})
			).toThrow(NODE_API_ENV.maxPerAccount);
		}
	});

	test("the node API needs a node provider", () => {
		const nodeApi = parseNodeApiConfig({ [NODE_API_ENV.keys]: `ryu=${hash}` });
		expect(() =>
			assertNodeApiConfig({ azure: null, hetznerNodes: null, nodeApi })
		).toThrow("node provider");
		expect(() =>
			assertNodeApiConfig({ azure: {}, hetznerNodes: null, nodeApi })
		).not.toThrow();
		expect(() =>
			assertNodeApiConfig({ azure: null, hetznerNodes: null, nodeApi: null })
		).not.toThrow();
	});
});
