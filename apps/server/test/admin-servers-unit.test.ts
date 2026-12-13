import { describe, expect, test } from "bun:test";
import {
	complimentaryVcpu,
	planForMemoryMb,
} from "@alchemy/shared/admin-servers";

import {
	DEFAULT_ADMIN_SERVERS_MAX,
	parseAdminServersConfig,
} from "../src/config-admin-servers";
import { ApiHttpError } from "../src/lib/errors";
import { createHetznerReader } from "../src/lib/hetzner-api";
import { cpuLimitOf } from "../src/lib/runtime-config";
import { startsSwitchFor } from "../src/lib/starts-paused";
import { AdminServerCatalog } from "../src/services/admin-server-options";

/**
 * Complimentary servers without a database: the env they are configured
 * from, the catalog of providers, regions and sizes an operator may pick
 * (Azure from config, Hetzner from a mocked `/server_types`), and their
 * exemption from the pause switch for starts. The drivers and the routing
 * are in `admin-servers-drivers.test.ts`, the routes in
 * `admin-servers-mongo.test.ts`.
 */

/** `/server_types` of a Hetzner project: name, cores, GB, arch, stock. */
type TypeRow = [string, number, number, "arm" | "x86", Record<string, boolean>];

const TYPES: TypeRow[] = [
	["cpx22", 2, 4, "x86", { fsn1: true, hel1: true, nbg1: false }],
	["cpx32", 4, 8, "x86", { fsn1: true, hel1: false }],
	["cpx42", 8, 16, "x86", { fsn1: false, hel1: false }],
	["cax21", 4, 8, "arm", { fsn1: true, hel1: true }],
	["cpx11", 2, 2, "x86", { fsn1: true, hel1: true }],
];

function serverTypesFetch(rows: TypeRow[] = TYPES) {
	const calls: string[] = [];
	let fail = false;
	const fetch = ((input: string | URL) => {
		const url = new URL(String(input));
		calls.push(url.pathname);
		if (fail) {
			return Promise.resolve(new Response("down", { status: 503 }));
		}
		const body = {
			meta: { pagination: { next_page: null } },
			server_types: rows.map(([name, cores, memory, architecture, stock]) => ({
				architecture,
				cores,
				locations: Object.entries(stock).map(([location, available]) => ({
					available,
					name: location,
				})),
				memory,
				name,
			})),
		};
		return Promise.resolve(Response.json(body));
	}) as typeof globalThis.fetch;
	return {
		calls,
		failFromNowOn: () => {
			fail = true;
		},
		fetch,
	};
}

const catalog = (
	options: {
		azure?: boolean;
		hetzner?: boolean;
		now?: () => number;
		reader?: ReturnType<typeof serverTypesFetch>;
	} = {}
) => {
	const reader = options.reader ?? serverTypesFetch();
	return new AdminServerCatalog({
		azure:
			options.azure === false
				? null
				: { regions: new Map([["eastasia", "/subnets/servers"]]) },
		azureSizes: ["Standard_B2als_v2", "Standard_B4as_v2"],
		hetzner:
			options.hetzner === false
				? null
				: {
						locations: ["fsn1", "hel1", "nbg1"],
						serverTypes: ["cpx22", "cpx32", "cpx42", "cax21", "cpx11"],
					},
		hetznerReader:
			options.hetzner === false
				? null
				: createHetznerReader({
						baseUrl: "https://hetzner.invalid/v1",
						fetch: reader.fetch,
						token: "hetzner-token-not-real",
					}),
		now: options.now,
	});
};

async function refusal(run: Promise<unknown>): Promise<string> {
	const error = await run.then(
		() => null,
		(caught: unknown) => caught
	);
	expect(error).toBeInstanceOf(ApiHttpError);
	expect((error as ApiHttpError).status).toBe(400);
	return (error as ApiHttpError).message;
}

describe("complimentary servers: config", () => {
	test("off without an https URL the VMs can reach", () => {
		expect(parseAdminServersConfig({}).agentApiUrl).toBeNull();
		expect(
			parseAdminServersConfig({ PUBLIC_API_URL: "http://localhost:3000" })
				.agentApiUrl
		).toBeNull();
		expect(() =>
			parseAdminServersConfig({
				ADMIN_SERVERS_AGENT_API_URL: "http://api.example.com",
			})
		).toThrow("ADMIN_SERVERS_AGENT_API_URL");
	});

	test("the agent URL falls back to an https PUBLIC_API_URL", () => {
		expect(
			parseAdminServersConfig({ PUBLIC_API_URL: "https://api.example.com/" })
				.agentApiUrl
		).toBe("https://api.example.com");
	});

	test("Azure sizes default to small B-series v2 and refuse unknown sizes", () => {
		const config = parseAdminServersConfig({});
		expect(config.azureSizes).toContain("Standard_B2als_v2");
		expect(config.hetzner).toBeNull();
		expect(() =>
			parseAdminServersConfig({ ADMIN_AZURE_SIZES: "Standard_D96as_v5" })
		).toThrow("ADMIN_AZURE_SIZES");
	});

	test("Hetzner is off unless ADMIN_SERVERS_HETZNER_ENABLED is exactly 1", () => {
		const tokens = {
			ADMIN_HETZNER_TOKEN: "admin-token-not-real",
			HCLOUD_TOKEN: "platform-token-not-real",
		};
		expect(parseAdminServersConfig(tokens).hetzner).toBeNull();
		expect(
			parseAdminServersConfig({ HCLOUD_TOKEN: "platform-token-not-real" })
				.hetzner
		).toBeNull();
		expect(
			parseAdminServersConfig({ ...tokens, ADMIN_SERVERS_HETZNER_ENABLED: "0" })
				.hetzner
		).toBeNull();
		expect(
			parseAdminServersConfig({ ADMIN_SERVERS_HETZNER_ENABLED: "1" }).hetzner
		).toBeNull();
		expect(
			parseAdminServersConfig({ ...tokens, ADMIN_SERVERS_HETZNER_ENABLED: "1" })
				.hetzner
		).not.toBeNull();
		expect(() =>
			parseAdminServersConfig({
				...tokens,
				ADMIN_SERVERS_HETZNER_ENABLED: "true",
			})
		).toThrow("ADMIN_SERVERS_HETZNER_ENABLED");
	});

	test("ADMIN_SERVERS_MAX defaults to 5 and must be a whole number", () => {
		expect(parseAdminServersConfig({}).max).toBe(DEFAULT_ADMIN_SERVERS_MAX);
		expect(DEFAULT_ADMIN_SERVERS_MAX).toBe(5);
		expect(parseAdminServersConfig({ ADMIN_SERVERS_MAX: " 2 " }).max).toBe(2);
		expect(parseAdminServersConfig({ ADMIN_SERVERS_MAX: "0" }).max).toBe(0);
		for (const bad of ["-1", "2.5", "many"]) {
			expect(() => parseAdminServersConfig({ ADMIN_SERVERS_MAX: bad })).toThrow(
				"ADMIN_SERVERS_MAX"
			);
		}
	});

	test("Hetzner needs a token; ADMIN_HETZNER_TOKEN wins over HCLOUD_TOKEN", () => {
		const config = parseAdminServersConfig({
			ADMIN_HETZNER_LOCATIONS: "FSN1, hel1",
			ADMIN_HETZNER_TOKEN: "admin-token-not-real",
			ADMIN_SERVERS_HETZNER_ENABLED: "1",
			HCLOUD_TOKEN: "platform-token-not-real",
		});
		expect(config.hetzner).toMatchObject({
			image: "ubuntu-24.04",
			locations: ["fsn1", "hel1"],
			token: "admin-token-not-real",
		});
		expect(() =>
			parseAdminServersConfig({
				ADMIN_HETZNER_LOCATIONS: "mars1",
				ADMIN_HETZNER_TOKEN: "admin-token-not-real",
				ADMIN_SERVERS_HETZNER_ENABLED: "1",
			})
		).toThrow("ADMIN_HETZNER_LOCATIONS");
		expect(() =>
			parseAdminServersConfig({
				ADMIN_HETZNER_SERVER_TYPES: "big one",
				ADMIN_HETZNER_TOKEN: "admin-token-not-real",
				ADMIN_SERVERS_HETZNER_ENABLED: "1",
			})
		).toThrow("ADMIN_HETZNER_SERVER_TYPES");
	});
});

describe("complimentary servers: the catalog", () => {
	test("Azure: every configured size in every configured region", async () => {
		const { providers } = await catalog({ hetzner: false }).list();
		expect(providers).toHaveLength(1);
		expect(providers[0]).toEqual({
			id: "azure",
			label: "Azure",
			regions: [
				{
					id: "eastasia",
					label: expect.any(String),
					sizes: ["Standard_B2als_v2", "Standard_B4as_v2"],
				},
			],
			sizes: [
				{
					id: "Standard_B2als_v2",
					memoryMb: 4096,
					planId: planForMemoryMb(4096)?.id ?? "",
					vcpu: 2,
				},
				{
					id: "Standard_B4as_v2",
					memoryMb: 16_384,
					planId: planForMemoryMb(16_384)?.id ?? "",
					vcpu: 4,
				},
			],
		});
	});

	test("Hetzner: x86 types in stock per location, from /server_types", async () => {
		const { providers } = await catalog({ azure: false }).list();
		expect(providers.map((provider) => provider.id)).toEqual(["hetzner"]);
		const [hetzner] = providers;
		// nbg1 sells none of the listed types: not offered at all.
		expect(hetzner?.regions.map((region) => [region.id, region.sizes])).toEqual(
			[
				["fsn1", ["cpx22", "cpx32"]],
				["hel1", ["cpx22"]],
			]
		);
		// Arm types never; out-of-stock types nowhere; too small for any plan.
		expect(hetzner?.sizes.map((size) => size.id)).toEqual(["cpx22", "cpx32"]);
		expect(hetzner?.sizes[1]).toMatchObject({ memoryMb: 8192, vcpu: 4 });
	});

	test("Hetzner's read is cached, and the last good read survives an outage", async () => {
		let now = 1_000_000;
		const reader = serverTypesFetch();
		const offered = catalog({ azure: false, now: () => now, reader });
		await offered.list();
		await offered.list();
		expect(reader.calls).toHaveLength(1);
		reader.failFromNowOn();
		now += 24 * 60 * 60_000;
		const { providers } = await offered.list();
		expect(reader.calls).toHaveLength(2);
		expect(providers[0]?.regions.map((region) => region.id)).toEqual([
			"fsn1",
			"hel1",
		]);
	});

	test("a Hetzner project that never answered offers no Hetzner (no dead option)", async () => {
		const reader = serverTypesFetch();
		reader.failFromNowOn();
		const { providers } = await catalog({ reader }).list();
		expect(providers.map((provider) => provider.id)).toEqual(["azure"]);
	});

	test("nothing configured: no providers", async () => {
		const offered = catalog({ azure: false, hetzner: false });
		expect(offered.configured).toBe(false);
		expect(await offered.list()).toEqual({ providers: [] });
	});

	test("choose: a valid pick maps to a plan and a location", async () => {
		const offered = catalog();
		const azure = await offered.choose({
			provider: "azure",
			region: "eastasia",
			size: "Standard_B2als_v2",
		});
		expect(String(azure.plan.id)).toBe(String(planForMemoryMb(4096)?.id));
		expect(azure.region).toBe("eastasia");
		const hetzner = await offered.choose({
			provider: "hetzner",
			region: "fsn1",
			size: "cpx32",
		});
		expect(hetzner).toMatchObject({ location: "fsn1", region: "fsn1" });
		expect(hetzner.size).toMatchObject({ id: "cpx32", memoryMb: 8192 });
	});

	test("choose: forged picks are refused with 400", async () => {
		const offered = catalog();
		expect(
			await refusal(
				offered.choose({
					provider: "azure",
					region: "westeurope",
					size: "Standard_B2als_v2",
				})
			)
		).toContain('no region "westeurope"');
		// A size Azure may sell but the operator did not allow (paid outside the credit).
		expect(
			await refusal(
				offered.choose({
					provider: "azure",
					region: "eastasia",
					size: "Standard_D96as_v5",
				})
			)
		).toContain("does not offer");
		// In the list, but out of stock in that location.
		expect(
			await refusal(
				offered.choose({ provider: "hetzner", region: "hel1", size: "cpx32" })
			)
		).toContain("does not offer");
		expect(
			await refusal(
				offered.choose({ provider: "hetzner", region: "fsn1", size: "cax21" })
			)
		).toContain("does not offer");
		expect(
			await refusal(
				catalog({ azure: false }).choose({
					provider: "azure",
					region: "eastasia",
					size: "Standard_B2als_v2",
				})
			)
		).toContain("not set up");
	});
});

describe("complimentary servers: the pause switch for starts", () => {
	test("never applies to a complimentary server", () => {
		const paused = { startsPaused: true };
		expect(
			startsSwitchFor(paused, { complimentary: { provider: "azure" } })
		).toEqual({ startsPaused: false });
		expect(startsSwitchFor(paused, { complimentary: null })).toBe(paused);
		expect(startsSwitchFor(paused, null)).toBe(paused);
	});
});

describe("complimentary servers: the CPU limit", () => {
	test("is capped to the VM's vCPUs, never above the plan", () => {
		// Standard_B4as_v2 (16 GB, 4 vCPU) runs the 16 GB plan.
		const plan = planForMemoryMb(16_384);
		expect(plan?.vcpu).toBeGreaterThan(4);
		const azure = {
			complimentary: { provider: "azure", size: "Standard_B4as_v2" },
		} as const;
		expect(cpuLimitOf(azure, plan?.vcpu ?? 0)).toBe(4);
		// The stored count wins; the plan stays the ceiling.
		expect(
			cpuLimitOf(
				{ complimentary: { provider: "hetzner", size: "cpx31", vcpu: 4 } },
				8
			)
		).toBe(4);
		expect(
			cpuLimitOf(
				{ complimentary: { provider: "hetzner", size: "ccx63", vcpu: 48 } },
				8
			)
		).toBe(8);
	});

	test("keeps the plan's vCPUs when the VM is unknown or not complimentary", () => {
		expect(cpuLimitOf({ complimentary: null }, 8)).toBe(8);
		expect(cpuLimitOf({}, 8)).toBe(8);
		expect(
			cpuLimitOf({ complimentary: { provider: "hetzner", size: "cpx31" } }, 8)
		).toBe(8);
		expect(
			complimentaryVcpu({ provider: "azure", size: "Standard_D96as_v5" })
		).toBeNull();
	});
});
