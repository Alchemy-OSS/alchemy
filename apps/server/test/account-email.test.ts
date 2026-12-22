import { describe, expect, test } from "bun:test";
import type { AccountEmails } from "@alchemy/auth/lib/account-emails";

import { createAccountEmails } from "../src/lib/account-email";
import type { EmailMessage } from "../src/lib/email";

const WEB_URL = "https://panel.example.test";
const USER = { email: "sam@example.com", name: "Sam" };
const AT = new Date("2026-12-16T10:00:00.000Z");

function recording(accept = true) {
	const sent: EmailMessage[] = [];
	const emails = createAccountEmails(
		{
			send: (message) => {
				sent.push(message);
				return Promise.resolve(accept);
			},
		},
		WEB_URL
	) as AccountEmails;
	return { emails, sent };
}

describe("createAccountEmails", () => {
	test("is absent without a transport, so no change is offered", () => {
		expect(createAccountEmails(null, WEB_URL)).toBeUndefined();
	});

	test("the notice goes to the current address, without the link", async () => {
		const { emails, sent } = recording();
		await emails.emailChangeNotice({
			newEmail: "new.sam@example.com",
			requestedAt: AT,
			user: USER,
		});
		expect(sent).toHaveLength(1);
		expect(sent[0]?.to).toBe(USER.email);
		expect(sent[0]?.template).toBe("email-change-notice");
		expect(sent[0]?.html).toContain(`href="${WEB_URL}/account/security"`);
		// The old inbox learns that it changes, not the full new address.
		expect(sent[0]?.text).not.toContain("new.sam@example.com");
	});

	test("the link goes to the new address", async () => {
		const { emails, sent } = recording();
		await emails.emailChangeVerify({
			expiresInMinutes: 60,
			name: USER.name,
			to: "new.sam@example.com",
			url: "https://api.example.test/confirm?token=t",
		});
		expect(sent[0]?.to).toBe("new.sam@example.com");
		expect(sent[0]?.template).toBe("email-change-verify");
		expect(sent[0]?.text).toContain("https://api.example.test/confirm?token=t");
	});

	test("the password notice goes to the account's address", async () => {
		const { emails, sent } = recording();
		await emails.passwordChanged({ changedAt: AT, user: USER });
		expect(sent[0]?.to).toBe(USER.email);
		expect(sent[0]?.template).toBe("password-changed");
		expect(sent[0]?.html).toContain(`href="${WEB_URL}/account/security"`);
	});

	test("a passkey change is told to the account's address", async () => {
		const { emails, sent } = recording();
		await emails.passkeyChanged({
			change: "added",
			changedAt: AT,
			user: USER,
		});
		expect(sent[0]?.to).toBe(USER.email);
		expect(sent[0]?.template).toBe("passkey-changed");
		expect(sent[0]?.html).toContain(`href="${WEB_URL}/account/security"`);
	});

	test("a two-step change is told to the account's address", async () => {
		const { emails, sent } = recording();
		for (const change of ["enabled", "disabled", "codes", "reset"] as const) {
			await emails.twoStepChanged({ change, changedAt: AT, user: USER });
		}
		expect(sent).toHaveLength(4);
		expect(new Set(sent.map((mail) => mail.subject)).size).toBe(4);
		for (const mail of sent) {
			expect(mail.to).toBe(USER.email);
			expect(mail.template).toBe("two-step-changed");
			expect(mail.html).toContain(`href="${WEB_URL}/account/security"`);
		}
	});

	test("a refused mail is an error, so the link waits for its notice", async () => {
		const { emails } = recording(false);
		await expect(
			emails.emailChangeNotice({
				newEmail: "new.sam@example.com",
				requestedAt: AT,
				user: USER,
			})
		).rejects.toThrow("email-change-notice");
	});
});
