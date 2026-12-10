import { describe, expect, test } from "bun:test";
import {
	assertOvhConfig,
	DEFAULT_OVH_IMAGE,
	DEFAULT_OVH_NODE_FLAVOR,
	DEFAULT_OVH_NODE_VOLUME_GB,
	OVH_API_URLS,
	parseOvhConfig,
} from "../src/config-ovh";
import { FAKE_OVH_KEYS, OVH_TEST_ENV } from "./helpers/fake-ovh";

/**
 * `OVH_*`: off while unset, a boot failure while partly set or malformed
 * (naming the variable, never a value), and lowercase regions and flavors
 * with the defaults first in the allow-lists.
 */

const parse = (env: Record<string, unknown> = {}) =>
	parseOvhConfig({ ...OVH_TEST_ENV, ...env });

const failure = (env: Record<string, unknown>): string => {
	try {
		parse(env);
	} catch (error) {
		return (error as Error).message;
	}
	throw new Error("the env was accepted");
};

describe("OVH config", () => {
	test("unset or blank is off; partly set names what is missing", () => {
		expect(parseOvhConfig({})).toBeNull();
		expect(parseOvhConfig({ OVH_ENDPOINT: " ", OVH_REGION: "" })).toBeNull();
		expect(() =>
			parseOvhConfig({
				OVH_APPLICATION_SECRET: FAKE_OVH_KEYS.applicationSecret,
			})
		).toThrow(
			"OVH is partly configured; also set OVH_ENDPOINT, OVH_APPLICATION_KEY, OVH_CONSUMER_KEY, OVH_CLOUD_PROJECT_SERVICE, OVH_REGION, OVH_AGENT_BUNDLE_URL, OVH_AGENT_BUNDLE_SHA256"
		);
	});

	test("defaults, lowercase regions and flavors, the defaults first", () => {
		const config = parse({
			OVH_ENDPOINT: "EU",
			OVH_NODE_FLAVORS: "C3-8, b2-7",
			OVH_REGIONS: "WAW1, gra11, sbg5",
		});
		expect(config).toMatchObject({
			endpoint: "eu",
			image: DEFAULT_OVH_IMAGE,
			inboundSources: ["198.51.100.7/32"],
			nodeFlavor: DEFAULT_OVH_NODE_FLAVOR,
			nodeFlavors: ["b2-7", "c3-8"],
			nodeVolumeGb: DEFAULT_OVH_NODE_VOLUME_GB,
			region: "gra11",
			regions: ["gra11", "waw1", "sbg5"],
		});
		expect(OVH_API_URLS[config?.endpoint ?? "eu"]).toBe(
			"https://eu.api.ovh.com/1.0"
		);
	});

	test("malformed values fail the boot, naming the variable", () => {
		const cases: [Record<string, unknown>, string][] = [
			[{ OVH_ENDPOINT: "asia" }, "OVH_ENDPOINT must be eu, ca or us"],
			[{ OVH_CLOUD_PROJECT_SERVICE: "../me" }, "OVH_CLOUD_PROJECT_SERVICE"],
			[{ OVH_REGIONS: "gra 11" }, "OVH_REGION / OVH_REGIONS"],
			[{ OVH_NODE_FLAVOR: "big" }, "OVH_NODE_FLAVOR / OVH_NODE_FLAVORS"],
			[{ OVH_IMAGE: "$(reboot)" }, "OVH_IMAGE"],
			[{ OVH_NODE_VOLUME_GB: "9" }, "OVH_NODE_VOLUME_GB"],
			[{ OVH_NODE_VOLUME_GB: "1001" }, "OVH_NODE_VOLUME_GB"],
			[{ OVH_NODE_VOLUME_GB: "20.5" }, "OVH_NODE_VOLUME_GB"],
			[
				{ OVH_AGENT_BUNDLE_URL: "http://downloads.example.com/a.js" },
				"OVH_AGENT_BUNDLE_URL",
			],
			[{ OVH_AGENT_BUNDLE_SHA256: "abc" }, "OVH_AGENT_BUNDLE_SHA256"],
		];
		for (const [env, name] of cases) {
			expect(failure(env)).toContain(name);
		}
	});

	test("the gateway sources are IPv4 addresses or CIDRs, never wider than /8", () => {
		for (const source of [
			"0.0.0.0/0",
			"0.0.0.0/1",
			"8.0.0.0/7",
			"::/0",
			"gateway",
			"198.51.100.7/33",
		]) {
			expect(failure({ OVH_NODE_INBOUND_SOURCES: source })).toContain(
				"OVH_NODE_INBOUND_SOURCES"
			);
		}
		expect(failure({ OVH_NODE_INBOUND_SOURCES: "8.0.0.0/7" })).toContain(
			"never wider than /8"
		);
		expect(
			parse({ OVH_NODE_INBOUND_SOURCES: "10.0.0.0/8, 198.51.100.7" })
				?.inboundSources
		).toEqual(["10.0.0.0/8", "198.51.100.7"]);
		expect(parse({ OVH_NODE_INBOUND_SOURCES: "" })?.inboundSources).toEqual([]);
	});

	test("an error never carries a credential", () => {
		const message = failure({ OVH_ENDPOINT: "asia" });
		for (const secret of Object.values(FAKE_OVH_KEYS)) {
			expect(message).not.toContain(secret);
		}
	});

	test("PROVISIONER_DRIVER=ovh needs OVH_*", () => {
		expect(() =>
			assertOvhConfig({ ovh: null, provisionerDriver: "ovh" })
		).toThrow('OVH_* is required when PROVISIONER_DRIVER="ovh"');
		expect(() =>
			assertOvhConfig({ ovh: null, provisionerDriver: "alchemy" })
		).not.toThrow();
		expect(() =>
			assertOvhConfig({ ovh: parse(), provisionerDriver: "ovh" })
		).not.toThrow();
	});
});
