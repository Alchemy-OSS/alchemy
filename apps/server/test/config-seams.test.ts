import { describe, expect, test } from "bun:test";
import { PLANS } from "@alchemy/shared/plans";

import { parseE2eConfig, parseSoldOutPairs } from "../src/config-seams";
import { HetznerAvailability } from "../src/lib/hetzner-availability";

describe("v5 e2e seams", () => {
	test("refused in production", () => {
		expect(() =>
			parseE2eConfig({
				E2E_MAIL_SINK_URL: "http://127.0.0.1:9",
				E2E_TEST_ROUTES: undefined,
				NODE_ENV: "production",
				NOTIFY_ALLOW_PRIVATE_HOSTS: undefined,
			} as never)
		).toThrow();
		expect(() =>
			parseE2eConfig({
				E2E_SOLD_OUT: "blaze@fsn1",
				NODE_ENV: "production",
			} as never)
		).toThrow("E2E_SOLD_OUT");
		expect(
			parseE2eConfig({
				E2E_TEST_ROUTES: "1",
				NODE_ENV: "test",
				NOTIFY_ALLOW_PRIVATE_HOSTS: "true",
			} as never)
		).toEqual({
			allowPrivateHosts: true,
			mailSinkUrl: null,
			soldOut: [],
			testRoutes: true,
		});
	});

	test("E2E_SOLD_OUT lists plan and location pairs; a typo fails the boot", () => {
		expect(parseSoldOutPairs(" blaze@fsn1, ember@nbg1 ,")).toEqual([
			{ location: "fsn1", planId: "blaze" },
			{ location: "nbg1", planId: "ember" },
		]);
		expect(parseSoldOutPairs(undefined)).toEqual([]);
		expect(() => parseSoldOutPairs("blaze@fra1")).toThrow("blaze@fra1");
		expect(() => parseSoldOutPairs("large@fsn1")).toThrow();
		expect(() => parseSoldOutPairs("blaze@fsn1@x")).toThrow();
	});

	test("the listed pairs are reported sold out on top of the static stock", async () => {
		const availability = new HetznerAvailability({
			reader: null,
			soldOut: parseSoldOutPairs("blaze@fsn1,blaze@nbg1"),
		});
		const answer = await availability.availability();
		expect(answer.source).toBe("static");
		expect(answer.plans.blaze).toEqual(
			PLANS.blaze.locations.filter(
				(location) => location !== "fsn1" && location !== "nbg1"
			)
		);
		expect(answer.plans.ember).toEqual([...PLANS.ember.locations]);
		expect(await availability.inStock("blaze", "fsn1")).toBe(false);
		expect(await availability.inStock("blaze", "hel1")).toBe(true);
	});
});
