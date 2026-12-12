import { describe, expect, test } from "bun:test";
import { DEFAULT_BRAND } from "@alchemy/shared/branding";

import {
	createPasswordResetSender,
	createVerificationSender,
	type EmailMessage,
	type EmailTransport,
	emailBrand,
} from "../src/lib/email";

/** A transport that keeps every message it is given. */
function recordingTransport(accept = true): {
	sent: EmailMessage[];
	transport: EmailTransport;
} {
	const sent: EmailMessage[] = [];
	return {
		sent,
		transport: {
			send: (message) => {
				sent.push(message);
				return Promise.resolve(accept);
			},
		},
	};
}

const USER = { email: "sam@example.com", name: "Sam" };
const WEB_URL = "https://panel.example.test";

/** The fields every sent email must carry, resolved (never a Promise). */
function expectComplete(message: EmailMessage | undefined): EmailMessage {
	expect(message).toBeDefined();
	const sent = message as EmailMessage;
	expect(sent).not.toBeInstanceOf(Promise);
	expect(sent.to).toBe(USER.email);
	expect(sent.subject.length).toBeGreaterThan(0);
	expect(sent.text.length).toBeGreaterThan(0);
	expect(sent.html).toContain("<html");
	return sent;
}

describe("Better Auth senders send the rendered templates", () => {
	test("the verification sender awaits the template and sends it", async () => {
		const { sent, transport } = recordingTransport();
		const send = createVerificationSender(transport, "production", WEB_URL);
		expect(send).not.toBeNull();
		await send?.({ url: "https://x.test/verify?t=1", user: USER });
		expect(sent).toHaveLength(1);
		const message = expectComplete(sent[0]);
		expect(message.template).toBe("verify-email");
		expect(message.subject).toBe("Verify your email for Alchemy");
		expect(message.text).toContain("https://x.test/verify?t=1");
		expect(message.html).toContain('href="https://x.test/verify?t=1"');
		// PUBLIC_WEB_URL places the logo and footer links.
		expect(message.html).toContain(`${WEB_URL}/brand/alchemy-logo-black.png`);
	});

	test("the password reset sender awaits the template and sends it", async () => {
		const { sent, transport } = recordingTransport();
		const send = createPasswordResetSender(transport, "production", WEB_URL);
		expect(send).not.toBeNull();
		await send?.({ url: "https://x.test/reset?t=2", user: USER });
		expect(sent).toHaveLength(1);
		const message = expectComplete(sent[0]);
		expect(message.template).toBe("password-reset");
		expect(message.subject).toBe("Reset your Alchemy password");
		expect(message.text).toContain("https://x.test/reset?t=2");
		expect(message.html).toContain(`${WEB_URL}/support`);
	});

	test("a refused send is an error Better Auth can report", async () => {
		const { transport } = recordingTransport(false);
		const verify = createVerificationSender(transport, "production", WEB_URL);
		const reset = createPasswordResetSender(transport, "production", WEB_URL);
		await expect(
			verify?.({ url: "https://x.test/v", user: USER }) ?? Promise.resolve()
		).rejects.toThrow("Could not send the verification email");
		await expect(
			reset?.({ url: "https://x.test/r", user: USER }) ?? Promise.resolve()
		).rejects.toThrow("Could not send the password reset email");
	});
});

describe("emailBrand", () => {
	test("the upstream brand uses the site's logos and /support", () => {
		const brand = emailBrand(DEFAULT_BRAND, `${WEB_URL}/`);
		expect(brand.webUrl).toBe(WEB_URL);
		expect(brand.logoUrl).toBe(`${WEB_URL}/brand/alchemy-logo-black.png`);
		expect(brand.logoDarkUrl).toBe(`${WEB_URL}/brand/alchemy-logo-white.png`);
		expect(brand.supportUrl).toBe(`${WEB_URL}/support`);
	});

	test("a white-label brand keeps its BRAND_* logo and support page", () => {
		const brand = emailBrand(
			{
				logoDarkUrl: "/acme-white.png",
				logoUrl: "/acme.png",
				name: "Acme Hosting",
				supportUrl: "https://help.acme.test/",
			},
			WEB_URL
		);
		expect(brand.name).toBe("Acme Hosting");
		expect(brand.logoUrl).toBe(`${WEB_URL}/acme.png`);
		expect(brand.logoDarkUrl).toBe(`${WEB_URL}/acme-white.png`);
		expect(brand.supportUrl).toBe("https://help.acme.test/");
	});

	test("a white-label brand without a logo gets a text wordmark", () => {
		const brand = emailBrand({ name: "Acme Hosting" }, WEB_URL);
		expect(brand.logoUrl).toBeNull();
		expect(brand.logoDarkUrl).toBeNull();
		expect(brand.supportUrl).toBe(`${WEB_URL}/support`);
	});
});
