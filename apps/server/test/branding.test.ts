import { afterEach, describe, expect, test } from "bun:test";
import {
	type Brand,
	BrandConfigError,
	DEFAULT_BRAND,
} from "@alchemy/shared/branding";
import type { NotificationPayload } from "@alchemy/shared/notifications";

import {
	brandedSender,
	brandUserAgentToken,
	loadServerBrand,
	resetServerBrand,
	serverBrand,
} from "../src/lib/brand";
import {
	createResendTransport,
	inviteEmail,
	passwordResetEmail,
	verificationEmail,
} from "../src/lib/email";
import { notificationUserAgent } from "../src/notifications/deliver";
import { discordBody } from "../src/notifications/render";
import {
	opsEventBody,
	opsWebhookBody,
} from "../src/services/platform-watchdog";

/** Any mention of the upstream product name. */
const ALCHEMY_NAME = /alchemy/i;

const ACME: Brand = {
	...DEFAULT_BRAND,
	emailSenderName: "Acme Support",
	name: "Acme & Sons Hosting",
	shortName: "Acme",
};

const payload: NotificationPayload = {
	data: {},
	event: "server.crashed",
	id: "evt_1",
	message: "The server stopped unexpectedly.",
	occurredAt: "2026-11-28T10:00:00.000Z",
	server: { id: "srv_1", name: "Survival" },
	severity: "critical",
	test: false,
	title: "Server crashed: Survival",
	version: 1,
};

afterEach(() => {
	resetServerBrand();
});

describe("server brand", () => {
	test("with no BRAND_* set it is the Alchemy default", () => {
		expect(loadServerBrand({})).toEqual(DEFAULT_BRAND);
		expect(serverBrand()).toEqual(DEFAULT_BRAND);
	});

	test("applies the API's BRAND_* overrides", () => {
		const brand = loadServerBrand({
			BRAND_EMAIL_SENDER_NAME: "Acme Support",
			BRAND_NAME: "Acme Hosting",
			BRAND_SHORT_NAME: "Acme",
		});
		expect(brand.name).toBe("Acme Hosting");
		expect(brand.shortName).toBe("Acme");
		expect(brand.emailSenderName).toBe("Acme Support");
		expect(serverBrand()).toBe(brand);
	});

	test("rejects an invalid value at start with a plain message", () => {
		expect(() => loadServerBrand({ BRAND_NAME: "<script>" })).toThrow(
			BrandConfigError
		);
		expect(() => loadServerBrand({ BRAND_SHORT_NAME: "x".repeat(40) })).toThrow(
			"BRAND_SHORT_NAME must be 1 to 30 characters"
		);
	});

	test("reads only the variables the API declares", () => {
		const reads: string[] = [];
		const env = new Proxy({} as Record<string, unknown>, {
			get(_target, key) {
				reads.push(String(key));
				return key === "BRAND_PRIMARY_COLOR" ? "not a colour" : undefined;
			},
		});
		expect(loadServerBrand(env)).toEqual(DEFAULT_BRAND);
		expect(reads.sort()).toEqual([
			"BRAND_EMAIL_SENDER_NAME",
			"BRAND_NAME",
			"BRAND_SHORT_NAME",
		]);
	});
});

describe("emails use the brand", () => {
	const input = { name: "Sam", to: "sam@example.com", url: "https://x.test/a" };

	test("defaults use the Alchemy copy of @alchemy/email", async () => {
		const verify = await verificationEmail(input, DEFAULT_BRAND);
		expect(verify.subject).toBe("Verify your email for Alchemy");
		expect(verify.text).toStartWith("Verify your email\n\nHey Sam,");
		expect(verify.text).toContain("https://x.test/a");
		expect(verify.html).toContain('href="https://x.test/a"');
		expect(verify.template).toBe("verify-email");
		const reset = await passwordResetEmail(input, DEFAULT_BRAND);
		expect(reset.subject).toBe("Reset your Alchemy password");
		expect(reset.text).toContain(
			"Someone asked for a new password for your Alchemy account."
		);
		const invite = await inviteEmail(
			{
				inviterName: "Ana",
				serverName: "Survival",
				to: "sam@example.com",
				url: "https://x.test/i",
			},
			DEFAULT_BRAND
		);
		expect(invite.subject).toBe('Ana invited you to "Survival"');
		expect(invite.text).toContain(
			"Ana invited you to help run the game server Survival on Alchemy."
		);
	});

	test("without a brand argument they read the loaded brand", async () => {
		loadServerBrand({ BRAND_NAME: "Acme Hosting" });
		expect((await verificationEmail(input)).subject).toBe(
			"Verify your email for Acme Hosting"
		);
	});

	test("a custom name replaces Alchemy and is escaped in HTML", async () => {
		const site = { ...input, webUrl: "https://panel.acme.test" };
		for (const message of [
			await verificationEmail(site, ACME),
			await passwordResetEmail(site, ACME),
			await inviteEmail(
				{
					inviterName: "Ana",
					serverName: "Survival",
					to: "sam@example.com",
					url: "https://x.test/i",
					webUrl: "https://panel.acme.test",
				},
				ACME
			),
		]) {
			const all = `${message.subject}\n${message.text}\n${message.html}`;
			expect(all).not.toMatch(ALCHEMY_NAME);
			expect(message.text).toContain("Acme & Sons Hosting");
			expect(message.html).toContain("Acme &amp; Sons Hosting");
		}
		expect((await verificationEmail(input, ACME)).text).toContain(
			"sign up for Acme & Sons Hosting"
		);
	});

	test("the sender name replaces the one in EMAIL_FROM only when set", () => {
		const from = "Alchemy <noreply@example.com>";
		expect(brandedSender(from, DEFAULT_BRAND)).toBe(from);
		expect(brandedSender(from, ACME)).toBe(
			"Acme Support <noreply@example.com>"
		);
		expect(brandedSender("noreply@example.com", ACME)).toBe(
			"Acme Support <noreply@example.com>"
		);
		expect(brandedSender(from, { emailSenderName: 'Acme, "the" best' })).toBe(
			'"Acme, \\"the\\" best" <noreply@example.com>'
		);
	});

	test("the Resend transport sends from the branded sender", async () => {
		loadServerBrand({ BRAND_EMAIL_SENDER_NAME: "Acme Support" });
		const bodies: { from: string }[] = [];
		const transport = createResendTransport(
			"re_key",
			"Alchemy <noreply@example.com>",
			((_url: string, init: RequestInit) => {
				bodies.push(JSON.parse(String(init.body)));
				return Promise.resolve(new Response("{}", { status: 200 }));
			}) as unknown as typeof fetch
		);
		expect(
			await transport?.send({ html: "", subject: "s", text: "t", to: "a@b.c" })
		).toBe(true);
		expect(bodies[0]?.from).toBe("Acme Support <noreply@example.com>");
	});
});

describe("notifications use the brand", () => {
	test("Discord footer and username default to Alchemy", () => {
		const body = discordBody(payload, "https://app.test", DEFAULT_BRAND) as {
			embeds: { footer: { text: string } }[];
			username: string;
		};
		expect(body.username).toBe("Alchemy");
		expect(body.embeds[0]?.footer.text).toBe("Alchemy");
	});

	test("Discord footer and username follow a custom brand", () => {
		const body = discordBody(
			{ ...payload, test: true },
			"https://app.test",
			ACME
		) as { embeds: { footer: { text: string } }[]; username: string };
		expect(body.username).toBe("Acme & Sons Hosting");
		expect(body.embeds[0]?.footer.text).toBe(
			"Acme & Sons Hosting · test notification"
		);
	});

	test("the delivery User-Agent keeps today's value by default", () => {
		expect(notificationUserAgent(DEFAULT_BRAND)).toBe(
			"AlchemyGameCloud-Notifications/1"
		);
		expect(notificationUserAgent(ACME)).toBe("AcmeSonsHosting-Notifications/1");
		expect(brandUserAgentToken({ name: "Ünï" })).toBe("n");
		expect(brandUserAgentToken({ name: "ÜÏ" })).toBe("Panel");
	});

	test("operator alerts carry the short name", () => {
		const event = { key: "k", message: "m", title: "t" };
		expect(opsEventBody("https://example.com/hook", event)).toEqual({
			key: "k",
			text: "[Alchemy ALERT] t: m",
		});
		loadServerBrand({ BRAND_SHORT_NAME: "Acme" });
		expect(opsEventBody("https://example.com/hook", event)).toEqual({
			key: "k",
			text: "[Acme ALERT] t: m",
		});
		const discord = opsEventBody(
			"https://discord.com/api/webhooks/1/x",
			event
		) as { username: string };
		expect(discord.username).toBe("Acme watchdog");
		const notice = opsWebhookBody("https://example.com/hook", {
			alert: {
				key: "waker_stale:fsn1",
				kind: "waker_stale",
				message: "late",
				severity: "warning",
			},
			phase: "opened",
		} as Parameters<typeof opsWebhookBody>[1]);
		expect(notice.text).toBe("[Acme ALERT] waker_stale: late");
	});
});
