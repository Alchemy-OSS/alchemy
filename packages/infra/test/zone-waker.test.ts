import { describe, expect, test } from "bun:test";

import { readZoneWakerInputs } from "../src/zone-waker";

const token = "w".repeat(40);

describe("ZoneWaker stack inputs", () => {
	test("the stack declares exactly one waker, in the customer project", () => {
		const inputs = readZoneWakerInputs({
			HCLOUD_TOKEN: "customer-project",
			PLATFORM_API_HOST: "api.example.com",
			// Even when the env also names the platform project, the waker is declared here.
			PLATFORM_HCLOUD_TOKEN: "customer-project",
			PLATFORM_WAKER_LOCATIONS: "hil",
			WAKER_TOKEN: token,
		});
		expect(inputs.apiHost).toBe("api.example.com");
		expect(inputs.inputs.nodes.map((node) => node.location)).toEqual(["hil"]);
		expect(() =>
			readZoneWakerInputs({
				PLATFORM_API_HOST: "api.example.com",
				PLATFORM_WAKER_LOCATIONS: "eu-central:2",
				WAKER_TOKEN: token,
			})
		).toThrow("exactly one location");
		expect(() =>
			readZoneWakerInputs({
				PLATFORM_API_HOST: "api.example.com",
				WAKER_TOKEN: token,
			})
		).toThrow("exactly one location");
	});
});
