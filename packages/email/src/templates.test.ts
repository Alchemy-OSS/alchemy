import { describe, expect, test } from "bun:test";

import { AUTH_EMAILS } from "./auth-templates";
import { resolveEmailBrand } from "./components/brand";
import { formatDuration, maskEmail } from "./lib/format";
import { EMAIL_SAMPLES } from "./preview/samples";
import { renderSignInOtp } from "./templates/sign-in-otp";
import { renderVerifyEmail } from "./templates/verify-email";

/** U+2014, built from its code so this file holds no em dash itself. */
const EM_DASH = String.fromCodePoint(0x20_14);
const ATTRIBUTE_URL = /(?:href|src)="([^"]*)"/g;
const TEXT_URL = /\bhttps?:\/\/[^\s)]+/g;

function attributeUrls(html: string): string[] {
	return [...html.matchAll(ATTRIBUTE_URL)].map((match) => match[1] ?? "");
}

const rendered = await Promise.all(
	EMAIL_SAMPLES.map(async (sample) => ({
		email: await sample.render(),
		name: sample.name,
	}))
);

describe("every template", () => {
	test("has a sample", () => {
		expect(rendered.length).toBeGreaterThanOrEqual(25);
		expect(new Set(rendered.map((entry) => entry.name)).size).toBe(
			rendered.length
		);
	});

	for (const { email, name } of rendered) {
		describe(name, () => {
			test("renders a subject, HTML and a plain text version", () => {
				expect(email.subject.trim().length).toBeGreaterThan(0);
				expect(email.html).toStartWith("<!DOCTYPE html");
				expect(email.text.trim().length).toBeGreaterThan(40);
				expect(email.template.length).toBeGreaterThan(0);
			});

			test("has no em dash anywhere", () => {
				expect(email.subject).not.toContain(EM_DASH);
				expect(email.html).not.toContain(EM_DASH);
				expect(email.text).not.toContain(EM_DASH);
			});

			test("links and images are absolute https", () => {
				const urls = [
					...attributeUrls(email.html),
					...(email.text.match(TEXT_URL) ?? []),
				];
				expect(urls.length).toBeGreaterThan(0);
				for (const url of urls) {
					expect(url).toStartWith("https://");
				}
			});

			test("prints no empty values", () => {
				for (const body of [email.subject, email.text]) {
					expect(body).not.toContain("undefined");
					expect(body).not.toContain("null");
					expect(body).not.toContain("NaN");
				}
			});
		});
	}
});

describe("content", () => {
	test("a code is in the HTML and the text, never in the subject", async () => {
		const email = await renderSignInOtp({ code: "731205" });
		expect(email.html).toContain("731205");
		expect(email.text).toContain("731205");
		expect(email.subject).not.toContain("731205");
	});

	test("the action link is in the text version", async () => {
		const url = "https://alchemy.titan.tf/api/auth/verify-email?token=abc";
		const email = await renderVerifyEmail({ verifyUrl: url });
		expect(email.text).toContain(url);
		expect(email.text).toContain("Hi,");
	});

	test("a white-label brand without a logo gets a text wordmark", async () => {
		const brand = resolveEmailBrand({
			name: "Blockhost",
			upstream: false,
			webUrl: "https://panel.blockhost.example/",
		});
		expect(brand.logoUrl).toBeNull();
		expect(brand.supportUrl).toBe("https://panel.blockhost.example/support");
		const email = await renderVerifyEmail({
			brand,
			verifyUrl: "https://panel.blockhost.example/verify",
		});
		expect(email.subject).toBe("Verify your email for Blockhost");
		expect(email.html).not.toContain("alchemy-logo");
		expect(email.html).toContain("Blockhost");
	});

	test("the upstream brand uses the logo its own site serves", () => {
		const brand = resolveEmailBrand({
			name: "Alchemy",
			upstream: true,
			webUrl: "https://alchemy.titan.tf",
		});
		expect(brand.logoUrl).toBe(
			"https://alchemy.titan.tf/brand/alchemy-logo-black.png"
		);
	});

	test("a plain http logo is dropped rather than sent", () => {
		const brand = resolveEmailBrand({
			logoUrl: "http://cdn.example/logo.png",
			name: "Panel",
			upstream: false,
			webUrl: "https://panel.example",
		});
		expect(brand.logoUrl).toBeNull();
	});

	test("every Better Auth flow has a renderer", () => {
		expect(Object.keys(AUTH_EMAILS).sort()).toEqual([
			"accountDeleted",
			"changeEmailNotice",
			"changeEmailVerify",
			"magicLink",
			"newSignIn",
			"passwordChanged",
			"resetPassword",
			"signInOtp",
			"twoFactorOtp",
			"verifyEmail",
			"verifyEmailOtp",
		]);
	});
});

describe("format helpers", () => {
	test("durations read naturally", () => {
		expect(formatDuration(1)).toBe("1 minute");
		expect(formatDuration(5)).toBe("5 minutes");
		expect(formatDuration(60)).toBe("1 hour");
		expect(formatDuration(1440)).toBe("24 hours");
		expect(formatDuration(10_080)).toBe("7 days");
		expect(formatDuration(90)).toBe("90 minutes");
	});

	test("a masked address keeps its domain only", () => {
		expect(maskEmail("success@simulator.amazonses.com")).toBe(
			"su***@simulator.amazonses.com"
		);
		expect(maskEmail("a@b.co")).toBe("***@b.co");
		expect(maskEmail("not-an-address")).toBe("***");
	});
});
