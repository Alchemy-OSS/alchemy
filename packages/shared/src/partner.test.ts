import { describe, expect, test } from "bun:test";

import { apiKeyScopeNeedsOperator, CreateApiKeyInputSchema } from "./api-keys";
import { PartnerCheckoutInputSchema } from "./partner";
import {
	ExternalRefSchema,
	isReturnOrigin,
	partnerReturnAllowed,
} from "./partner-scope";

/** #105: what a partner key carries and what its checkout accepts. */

const scope = (partner: unknown, serverIds: unknown = "created") => ({
	name: "platform",
	scope: { partner, permissions: ["power"], serverIds },
});

describe("the partner scope", () => {
	test("takes exact https origins only", () => {
		for (const origin of ["https://shop.test", "https://shop.test:8443"]) {
			expect(isReturnOrigin(origin)).toBe(true);
		}
		for (const origin of [
			"http://shop.test",
			"https://*.shop.test",
			"https://shop.test/",
			"https://shop.test/done",
			"https://user@shop.test",
			"HTTPS://Shop.test",
			"shop.test",
			"*",
			"",
		]) {
			expect(isReturnOrigin(origin)).toBe(false);
		}
	});

	test("needs an origin and serverIds created, and only an operator gives it", () => {
		const parse = (value: unknown) =>
			CreateApiKeyInputSchema.safeParse(value).success;
		const partner = { returnOrigins: ["https://shop.test"] };
		expect(parse(scope(partner))).toBe(true);
		expect(parse(scope(partner, "*"))).toBe(false);
		expect(parse(scope({ returnOrigins: [] }))).toBe(false);
		expect(parse(scope({ returnOrigins: ["http://shop.test"] }))).toBe(false);
		expect(apiKeyScopeNeedsOperator({ partner, serverIds: "*" })).toBe(true);
	});

	test("a return address has to be on an origin of the key", () => {
		const origins = ["https://shop.test"];
		expect(partnerReturnAllowed("https://shop.test/a?b=1", origins)).toBe(true);
		for (const url of [
			"http://shop.test/a",
			"https://shop.test.evil.test/a",
			"https://evil.test/https://shop.test",
			"https://shop.test@evil.test/",
			"https://user:pw@shop.test/",
			"https://shop.test:8443/a",
			"data:text/html,x",
			"/a",
		]) {
			expect(partnerReturnAllowed(url, origins)).toBe(false);
		}
	});
});

describe("the partner checkout", () => {
	const input = {
		cancelUrl: "https://shop.test/cart",
		customerEmail: " Buyer@Example.test ",
		externalRef: "order:42",
		gameId: "minecraft-java",
		name: "Castle",
		planId: "ember",
		successUrl: "https://shop.test/done",
	};

	test("normalizes the email and refuses trials and add-ons", () => {
		expect(PartnerCheckoutInputSchema.parse(input).customerEmail).toBe(
			"buyer@example.test"
		);
		for (const extra of [{ trial: true }, { staticIp: true }]) {
			expect(
				PartnerCheckoutInputSchema.safeParse({ ...input, ...extra }).success
			).toBe(false);
		}
	});

	test("bounds the external reference", () => {
		for (const ref of ["a", "user_1.srv-2:3", "x".repeat(128)]) {
			expect(ExternalRefSchema.safeParse(ref).success).toBe(true);
		}
		for (const ref of ["", "a b", "a/b", "é", "x".repeat(129), "a\n"]) {
			expect(ExternalRefSchema.safeParse(ref).success).toBe(false);
		}
	});
});
