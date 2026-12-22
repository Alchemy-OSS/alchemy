import type { AccountEmails } from "@alchemy/auth/lib/account-emails";
import type { RenderedEmail } from "@alchemy/email/lib/render";
import { renderEmailChangeNotice } from "@alchemy/email/templates/email-change-notice";
import { renderEmailChangeVerify } from "@alchemy/email/templates/email-change-verify";
import { renderPasskeyChanged } from "@alchemy/email/templates/passkey-changed";
import { renderPasswordChanged } from "@alchemy/email/templates/password-changed";
import { renderTwoStepChanged } from "@alchemy/email/templates/two-step-changed";
import { ACCOUNT_SECURITY_PATH } from "@alchemy/shared/account-security";

import { addressed, type EmailTransport, emailBrand } from "./email";

/**
 * `createAuth({ accountEmails })`: the mails about account changes, over
 * the API's transport. Undefined without one, in every environment: the
 * email address then cannot be changed, rather than being offered a link
 * that never arrives.
 */
export function createAccountEmails(
	transport: EmailTransport | null,
	webUrl: string
): AccountEmails | undefined {
	if (!transport) {
		return;
	}
	const securityUrl = new URL(ACCOUNT_SECURITY_PATH, webUrl).toString();
	const send = async (rendered: RenderedEmail, to: string) => {
		if (!(await transport.send(addressed(rendered, to)))) {
			throw new Error(`Could not send the ${rendered.template} email`);
		}
	};
	return {
		emailChangeNotice: async ({ newEmail, requestedAt, user }) =>
			send(
				await renderEmailChangeNotice({
					brand: emailBrand(undefined, webUrl),
					name: user.name,
					newEmail,
					requestedAt,
					securityUrl,
				}),
				user.email
			),
		emailChangeVerify: async ({ expiresInMinutes, name, to, url }) =>
			send(
				await renderEmailChangeVerify({
					brand: emailBrand(undefined, webUrl),
					expiresInMinutes,
					name,
					verifyUrl: url,
				}),
				to
			),
		passkeyChanged: async ({ change, changedAt, user }) =>
			send(
				await renderPasskeyChanged({
					brand: emailBrand(undefined, webUrl),
					change,
					changedAt,
					name: user.name,
					securityUrl,
				}),
				user.email
			),
		passwordChanged: async ({ changedAt, user }) =>
			send(
				await renderPasswordChanged({
					brand: emailBrand(undefined, webUrl),
					changedAt,
					name: user.name,
					securityUrl,
				}),
				user.email
			),
		twoStepChanged: async ({ change, changedAt, user }) =>
			send(
				await renderTwoStepChanged({
					brand: emailBrand(undefined, webUrl),
					change,
					changedAt,
					name: user.name,
					securityUrl,
				}),
				user.email
			),
	};
}
