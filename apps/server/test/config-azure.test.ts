import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import {
	AZURE_ENV,
	assertAzureConfig,
	azureAgentBundle,
	azureImageFor,
	DEFAULT_AZURE_GUARD_TAG,
	DEFAULT_AZURE_IMAGE,
	DEFAULT_AZURE_IMAGE_ARM64,
	DEFAULT_AZURE_MAX_NODES,
	isArm64Size,
	parseAzureConfig,
} from "../src/config-azure";
import { azureTagValue, mergeAzureTags } from "../src/config-azure-tags";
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
			[AZURE_ENV.allowedSizes]: "Standard_B2als_v2, Standard_B2ats_v2",
			[AZURE_ENV.nodeInboundSources]: "203.0.113.4, 198.51.100.0/28",
			[AZURE_ENV.nodeNsg]: "node",
		});
		expect(config).toMatchObject({
			agentBundleSha256: "c".repeat(64),
			location: "southeastasia",
			nodeInboundSources: ["203.0.113.4", "198.51.100.0/28"],
			nodeNsg: "node",
			sizes: ["Standard_B2ats_v2", "Standard_B2als_v2"],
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
			[AZURE_ENV.allowedSizes, "B2s", "invalid size"],
			[AZURE_ENV.maxNodes, "0", AZURE_ENV.maxNodes],
			[AZURE_ENV.maxNodes, "2.5", AZURE_ENV.maxNodes],
			[AZURE_ENV.maxNodes, "ten", AZURE_ENV.maxNodes],
			[AZURE_ENV.nodeNsg, "vm", "subnet, node"],
			[AZURE_ENV.guardTag, "a/b", AZURE_ENV.guardTag],
			[AZURE_ENV.nodeIdTag, "alchemy-node-id", AZURE_ENV.nodeIdTag],
			[AZURE_ENV.nodeIdTag, "microsoft-id", "reserved by Azure"],
			[AZURE_ENV.resourceTags, "owner", '"<name>=<value>"'],
			[AZURE_ENV.resourceTags, "=x", '"<name>=<value>"'],
			[AZURE_ENV.resourceTags, "a<b=1", AZURE_ENV.resourceTags],
			[AZURE_ENV.resourceTags, "alchemy-managed=false", "Alchemy's own"],
			[AZURE_ENV.resourceTags, "Owner=a,owner=b", "twice"],
			[AZURE_ENV.resourceTags, `owner=${"v".repeat(257)}`, "256"],
			[
				AZURE_ENV.resourceTags,
				Array.from({ length: 11 }, (_, index) => `t${index}=1`).join(","),
				"at most 10",
			],
			[AZURE_ENV.image, "Canonical:ubuntu", AZURE_ENV.image],
			[AZURE_ENV.nodeInboundSources, "0.0.0.0/0", "never wider than /8"],
			[AZURE_ENV.nodeInboundSources, "10.0.0.0/7", "never wider than /8"],
			[AZURE_ENV.nodeInboundSources, "gateway.example.com", "never wider"],
		];
		for (const [name, value, expected] of cases) {
			const message = failure({
				...fullEnv(),
				[AZURE_ENV.nodeNsg]: "node",
				[name]: value,
			});
			expect(message).toContain(expected);
			expect(message).not.toContain(SECRET);
		}
	});

	test("the contract names: allowed sizes, the node cap, the NSG mode, the tags and the guard tag", () => {
		const plain = parseAzureConfig(fullEnv());
		// Unset: only AZURE_VM_SIZE is allowed, 10 nodes, no NSG of the node's own.
		expect(plain).toMatchObject({
			guardTag: "ryu-guard-state",
			maxNodes: 10,
			nodeIdTag: null,
			nodeNsg: "subnet",
			resourceTags: {},
			sizes: ["Standard_B2ats_v2"],
		});
		expect(DEFAULT_AZURE_MAX_NODES).toBe(10);
		expect(DEFAULT_AZURE_GUARD_TAG).toBe("ryu-guard-state");
		const full = parseAzureConfig({
			...fullEnv(),
			[AZURE_ENV.allowedSizes]: "Standard_B2ats_v2,Standard_B2als_v2",
			[AZURE_ENV.guardTag]: "budget-state",
			[AZURE_ENV.maxNodes]: "25",
			[AZURE_ENV.nodeIdTag]: "ryu-node-id",
			[AZURE_ENV.nodeNsg]: "SUBNET",
			[AZURE_ENV.resourceTags]: "owner=ryu-guard, managed-by=alchemy, note=",
		});
		expect(full).toMatchObject({
			guardTag: "budget-state",
			maxNodes: 25,
			nodeIdTag: "ryu-node-id",
			nodeNsg: "subnet",
			resourceTags: { "managed-by": "alchemy", note: "", owner: "ryu-guard" },
			sizes: ["Standard_B2ats_v2", "Standard_B2als_v2"],
		});
		// The old name is not an alias: it is not read at all.
		expect(
			parseAzureConfig({ ...fullEnv(), AZURE_VM_SIZES: "Standard_B2s" })?.sizes
		).toEqual(["Standard_B2ats_v2"]);
	});

	test("AZURE_NODE_INBOUND_SOURCES without AZURE_NODE_NSG=node fails the boot: it would open nothing", () => {
		for (const mode of [undefined, "subnet"]) {
			const message = failure({
				...fullEnv(),
				[AZURE_ENV.nodeInboundSources]: "203.0.113.4",
				...(mode ? { [AZURE_ENV.nodeNsg]: mode } : {}),
			});
			expect(message).toContain(AZURE_ENV.nodeInboundSources);
			expect(message).toContain("AZURE_NODE_NSG=subnet");
			expect(message).toContain("AZURE_NODE_NSG=node");
		}
	});

	test("a gateway source is never wider than /8, with no switch to allow it", () => {
		const sources = (value: string) =>
			parseAzureConfig({
				...fullEnv(),
				[AZURE_ENV.nodeInboundSources]: value,
				[AZURE_ENV.nodeNsg]: "node",
			})?.nodeInboundSources;
		expect(sources("10.0.0.0/8, 203.0.113.4/32, 198.51.100.7")).toEqual([
			"10.0.0.0/8",
			"203.0.113.4/32",
			"198.51.100.7",
		]);
		for (const wide of ["0.0.0.0/1", "128.0.0.0/4", "8.0.0.0/7"]) {
			const message = failure({
				...fullEnv(),
				[AZURE_ENV.nodeInboundSources]: `203.0.113.4, ${wide}`,
				[AZURE_ENV.nodeNsg]: "node",
			});
			expect(message).toBe(
				`${AZURE_ENV.nodeInboundSources} has "${wide}", not a gateway IPv4 address or CIDR (never wider than /8)`
			);
		}
	});

	test("AZURE_DEV_ARM_URL needs the explicit AZURE_DEV_FAKE=1 and a loopback URL, and neither is taken in production", () => {
		const dev = {
			...fullEnv(),
			[AZURE_ENV.devArmUrl]: "http://127.0.0.1:7790",
			[AZURE_ENV.devFake]: "1",
		};
		expect(parseAzureConfig(dev)?.devArmUrl).toBe("http://127.0.0.1:7790");
		expect(
			parseAzureConfig({ ...dev, NODE_ENV: "development" })?.devArmUrl
		).toBe("http://127.0.0.1:7790");
		expect(parseAzureConfig(fullEnv())?.devArmUrl).toBeNull();

		const { [AZURE_ENV.devFake]: _flag, ...urlOnly } = dev;
		const withoutFlag = failure(urlOnly);
		expect(withoutFlag).toContain(AZURE_ENV.devFake);
		expect(withoutFlag).toContain(AZURE_ENV.devArmUrl);
		for (const flag of ["true", "yes", "0"]) {
			expect(failure({ ...dev, [AZURE_ENV.devFake]: flag })).toContain(
				`${AZURE_ENV.devFake} must be "1"`
			);
		}

		const { [AZURE_ENV.devArmUrl]: _url, ...flagOnly } = dev;
		expect(failure(flagOnly)).toBe(
			`${AZURE_ENV.devFake} does nothing without ${AZURE_ENV.devArmUrl}; unset it`
		);

		for (const url of [
			"https://management.azure.com",
			"http://10.0.0.5:7790",
			"http://127.0.0.1:7790/path",
		]) {
			expect(failure({ ...dev, [AZURE_ENV.devArmUrl]: url })).toContain(
				`${AZURE_ENV.devArmUrl} must be the loopback URL`
			);
		}

		for (const env of [dev, urlOnly]) {
			expect(failure({ ...env, NODE_ENV: "production" })).toBe(
				`${AZURE_ENV.devArmUrl} is dev only and refused when NODE_ENV=production`
			);
		}
		expect(failure({ ...flagOnly, NODE_ENV: "production" })).toBe(
			`${AZURE_ENV.devFake} is dev only and refused when NODE_ENV=production`
		);
	});

	test("AZURE_NODE_ID_TAG may not repeat a tag of AZURE_RESOURCE_TAGS", () => {
		expect(
			failure({
				...fullEnv(),
				[AZURE_ENV.nodeIdTag]: "Node-Id",
				[AZURE_ENV.resourceTags]: "node-id=x",
			})
		).toContain(AZURE_ENV.nodeIdTag);
	});

	test("every subnet must sit in the subscription and resource group (the principal's only scope)", () => {
		const elsewhere = `/subscriptions/${SUB}/resourceGroups/network-rg/providers/Microsoft.Network/virtualNetworks/vnet/subnets/nodes`;
		const otherSub =
			"/subscriptions/00000000-0000-4000-8000-0000000000ff/resourceGroups/alchemy-nodes/providers/Microsoft.Network/virtualNetworks/vnet/subnets/nodes";
		for (const subnet of [elsewhere, otherSub]) {
			const message = failure({ ...fullEnv(), [AZURE_ENV.subnetId]: subnet });
			expect(message).toContain(AZURE_ENV.subnetId);
			expect(message).toContain(AZURE_ENV.resourceGroup);
			expect(
				failure({
					...fullEnv(),
					[AZURE_ENV.regions]: `westeurope=${subnet}`,
				})
			).toContain(AZURE_ENV.regions);
		}
		// Azure compares resource group names without case.
		const inGroup = `/subscriptions/${SUB.toUpperCase()}/resourceGroups/Alchemy-Nodes/providers/Microsoft.Network/virtualNetworks/vnet/subnets/eu`;
		expect(
			parseAzureConfig({
				...fullEnv(),
				[AZURE_ENV.regions]: `westeurope=${inGroup}`,
			})?.regions.get("westeurope")
		).toBe(inGroup);
	});

	test("each optional name alone, without the required block, fails with the missing names and no secret", () => {
		const optional = [
			[AZURE_ENV.allowedSizes, "Standard_B2als_v2"],
			[AZURE_ENV.maxNodes, "10"],
			[AZURE_ENV.nodeNsg, "subnet"],
			[AZURE_ENV.resourceTags, "owner=ryu-guard"],
			[AZURE_ENV.nodeIdTag, "ryu-node-id"],
			[AZURE_ENV.guardTag, "ryu-guard-state"],
			[AZURE_ENV.clientSecret, SECRET],
		] as const;
		for (const [name, value] of optional) {
			const message = failure({ [name]: value });
			expect(message).toContain("partly configured");
			for (const required of [
				AZURE_ENV.tenantId,
				AZURE_ENV.clientId,
				AZURE_ENV.subscriptionId,
				AZURE_ENV.resourceGroup,
				AZURE_ENV.location,
				AZURE_ENV.subnetId,
				AZURE_ENV.vmSize,
			]) {
				expect(message).toContain(required);
			}
			// The agent bundle is optional (admin servers use the API's own).
			expect(message).not.toContain(AZURE_ENV.agentBundleUrl);
			expect(message).not.toContain(SECRET);
		}
		// The whole block with the secret missing names only the secret's variable.
		const { [AZURE_ENV.clientSecret]: _secret, ...withoutSecret } = fullEnv();
		expect(failure(withoutSecret)).toBe(
			`Azure is partly configured; also set ${AZURE_ENV.clientSecret}`
		);
	});

	test("tag helpers compare names the way Azure does (without case)", () => {
		expect(
			mergeAzureTags({ basis: "trial", owner: "caller" }, { Owner: "ops" })
		).toEqual({ basis: "trial", Owner: "ops" });
		expect(
			azureTagValue({ "Ryu-Guard-State": "stopped" }, "ryu-guard-state")
		).toBe("stopped");
		expect(azureTagValue({ other: "x" }, "ryu-guard-state")).toBeNull();
		expect(azureTagValue(null, "ryu-guard-state")).toBeNull();
	});

	test("PROVISIONER_DRIVER=azure needs Azure", () => {
		expect(() =>
			assertAzureConfig({ azure: null, provisionerDriver: "azure" })
		).toThrow("AZURE_* is required");
		expect(() =>
			assertAzureConfig({ azure: null, provisionerDriver: "local" })
		).not.toThrow();
	});

	test("the agent bundle is optional, but its two variables go together", () => {
		const {
			[AZURE_ENV.agentBundleUrl]: _url,
			[AZURE_ENV.agentBundleSha256]: _sha,
			...withoutBundle
		} = fullEnv();
		const config = parseAzureConfig(withoutBundle);
		expect(config?.agentBundleUrl).toBeNull();
		expect(config?.agentBundleSha256).toBeNull();
		expect(config && azureAgentBundle(config)).toBeNull();
		expect(
			failure({
				...withoutBundle,
				[AZURE_ENV.agentBundleUrl]: "https://x.example/agent.js",
			})
		).toContain(AZURE_ENV.agentBundleSha256);
		expect(
			failure({
				...withoutBundle,
				[AZURE_ENV.agentBundleSha256]: "a".repeat(64),
			})
		).toContain(AZURE_ENV.agentBundleUrl);
		const full = parseAzureConfig(fullEnv());
		expect(full && azureAgentBundle(full)).toEqual({
			sha256: "c".repeat(64),
			url: "https://downloads.example.com/agent.js",
		});
		// The platform driver still needs the operator's bundle.
		expect(() =>
			assertAzureConfig({ azure: config, provisionerDriver: "azure" })
		).toThrow(AZURE_ENV.agentBundleUrl);
		expect(() =>
			assertAzureConfig({ azure: full, provisionerDriver: "azure" })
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
