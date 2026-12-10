import { describe, expect, test } from "bun:test";

import { STATIC_IP_ADDON } from "./addons";
import {
	isLegacyStaticIp,
	legacyStaticIpBilled,
	STATIC_IP_NOTICE_DAYS,
	staticIpNoticeText,
} from "./static-ip-notice";

const DAY_MS = 24 * 60 * 60_000;
const NOTICE = new Date("2026-12-01T09:00:00.000Z");
const BILLING_STARTS = new Date(
	NOTICE.getTime() + STATIC_IP_NOTICE_DAYS * DAY_MS
);
const legacy = { billing: { staticIpNoticeAt: NOTICE } };
/** Subscription text must not offer the add-on or a monthly price. */
const OFFERS_ADDON = /add the Static IP|a month\b/;

describe("pre-v5 Floating IPs (money review #5)", () => {
	test("only servers without the stored flag and not on a trial are pre-v5", () => {
		expect(isLegacyStaticIp({})).toBe(true);
		expect(isLegacyStaticIp({ staticIp: null })).toBe(true);
		expect(isLegacyStaticIp({ staticIp: true })).toBe(false);
		expect(isLegacyStaticIp({ staticIp: false })).toBe(false);
		expect(isLegacyStaticIp({ trial: { active: true } })).toBe(false);
	});

	test("not billed before the owner was told", () => {
		expect(legacyStaticIpBilled({}, BILLING_STARTS)).toBe(false);
	});

	test("not billed during the notice period, billed from its last moment on", () => {
		expect(
			legacyStaticIpBilled(legacy, new Date(BILLING_STARTS.getTime() - 1))
		).toBe(false);
		expect(legacyStaticIpBilled(legacy, BILLING_STARTS)).toBe(true);
	});

	test("a server that bought or turned off the add-on is not billed by this rule", () => {
		expect(
			legacyStaticIpBilled({ ...legacy, staticIp: false }, BILLING_STARTS)
		).toBe(false);
	});

	test("the notice names the servers and the date; usage gives the price, subscription the end", () => {
		const usage = staticIpNoticeText({
			mode: "usage",
			serverNames: ["Castle", "Arena"],
			settingsUrl: "https://app.test/servers",
			startsAt: BILLING_STARTS,
		});
		expect(usage.subject).toContain("2026-12-31");
		expect(usage.text).toContain("- Castle\n- Arena");
		expect(usage.text).toContain(
			`${STATIC_IP_ADDON.priceHourlyCents} cents per hour`
		);
		const subscription = staticIpNoticeText({
			mode: "subscription",
			serverNames: ["Castle"],
			settingsUrl: "https://app.test/servers",
			startsAt: BILLING_STARTS,
		});
		expect(subscription.subject).toBe(
			"Your free static IP address ends on 2026-12-31"
		);
		expect(subscription.text).toContain("- Castle");
		expect(subscription.text).toContain("wake-on-connect turns off");
		expect(subscription.text).not.toMatch(OFFERS_ADDON);
	});
});
