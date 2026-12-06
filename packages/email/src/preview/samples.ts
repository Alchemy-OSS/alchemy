import type { RenderedEmail } from "../lib/render";
import { renderAccountDeleted } from "../templates/account-deleted";
import { renderAccountDeletionScheduled } from "../templates/account-deletion-scheduled";
import { renderChannelDisabled } from "../templates/channel-disabled";
import { renderEmailChangeNotice } from "../templates/email-change-notice";
import { renderEmailChangeVerify } from "../templates/email-change-verify";
import { renderIdleServerDeletion } from "../templates/idle-server-deletion";
import { renderMagicLink } from "../templates/magic-link";
import { renderNewSignIn } from "../templates/new-sign-in";
import { renderOwnershipTransfer } from "../templates/ownership-transfer";
import { renderPasswordChanged } from "../templates/password-changed";
import { renderPasswordReset } from "../templates/password-reset";
import { renderPaymentFailed } from "../templates/payment-failed";
import { renderPaymentReceived } from "../templates/payment-received";
import { renderPlanRetired } from "../templates/plan-retired";
import { renderPriceChange } from "../templates/price-change";
import { renderServerInvite } from "../templates/server-invite";
import { renderServerNotification } from "../templates/server-notification";
import { renderSignInOtp } from "../templates/sign-in-otp";
import { renderSubscriptionCanceled } from "../templates/subscription-canceled";
import { renderTrialEnded } from "../templates/trial-ended";
import { renderTrialHoursLow } from "../templates/trial-hours-low";
import { renderTwoFactorOtp } from "../templates/two-factor-otp";
import { renderVerifyEmail } from "../templates/verify-email";
import { renderVerifyEmailOtp } from "../templates/verify-email-otp";
import { renderWelcome } from "../templates/welcome";

/**
 * Sample props of every template, for the tests and the preview PNGs. Links
 * point at the real site; the only address used is SES's success simulator.
 */
const SITE = "https://alchemy.titan.tf";
const SERVER = `${SITE}/servers/srv_8f2a`;
const SECURITY = `${SITE}/account/security`;
const AT = new Date("2026-12-06T06:05:00Z");
const LATER = new Date("2026-12-20T00:00:00Z");
const NAME = "Sam";
const SERVER_NAME = "Friday Survival";

export interface EmailSample {
	/** The template name, also the PNG file name. */
	name: string;
	render: () => Promise<RenderedEmail>;
}

export const EMAIL_SAMPLES: readonly EmailSample[] = [
	{
		name: "verify-email",
		render: () =>
			renderVerifyEmail({
				name: NAME,
				verifyUrl: `${SITE}/api/auth/verify-email?token=sample`,
			}),
	},
	{
		name: "verify-email-otp",
		render: () => renderVerifyEmailOtp({ code: "482913", name: NAME }),
	},
	{ name: "sign-in-otp", render: () => renderSignInOtp({ code: "731205" }) },
	{
		name: "magic-link",
		render: () =>
			renderMagicLink({
				signInUrl: `${SITE}/api/auth/magic-link/verify?token=sample`,
			}),
	},
	{
		name: "two-factor-otp",
		render: () => renderTwoFactorOtp({ code: "150946", name: NAME }),
	},
	{
		name: "password-reset",
		render: () =>
			renderPasswordReset({
				name: NAME,
				resetUrl: `${SITE}/reset-password?token=sample`,
			}),
	},
	{
		name: "password-changed",
		render: () =>
			renderPasswordChanged({
				changedAt: AT,
				name: NAME,
				securityUrl: SECURITY,
			}),
	},
	{
		name: "email-change-verify",
		render: () =>
			renderEmailChangeVerify({
				name: NAME,
				verifyUrl: `${SITE}/api/auth/verify-email?token=sample`,
			}),
	},
	{
		name: "email-change-notice",
		render: () =>
			renderEmailChangeNotice({
				name: NAME,
				newEmail: "success@simulator.amazonses.com",
				requestedAt: AT,
				securityUrl: SECURITY,
			}),
	},
	{
		name: "new-sign-in",
		render: () =>
			renderNewSignIn({
				device: "Chrome on Windows",
				ipAddress: "203.0.113.24",
				name: NAME,
				securityUrl: SECURITY,
				signedInAt: AT,
			}),
	},
	{
		name: "account-deleted",
		render: () => renderAccountDeleted({ deletedAt: AT, name: NAME }),
	},
	{
		name: "welcome",
		render: () => renderWelcome({ name: NAME, startUrl: `${SITE}/deploy` }),
	},
	{
		name: "server-invite",
		render: () =>
			renderServerInvite({
				acceptUrl: `${SITE}/invite/sample`,
				inviterName: "Alex",
				serverName: SERVER_NAME,
			}),
	},
	{
		name: "ownership-transfer",
		render: () =>
			renderOwnershipTransfer({
				ownerName: "Alex",
				serverName: SERVER_NAME,
				settingsUrl: `${SERVER}/settings`,
			}),
	},
	{
		name: "account-deletion-scheduled",
		render: () =>
			renderAccountDeletionScheduled({
				cancelUrl: `${SITE}/account/data`,
				name: NAME,
				purgeAt: LATER,
			}),
	},
	{
		name: "payment-received",
		render: () =>
			renderPaymentReceived({
				amountCents: 1200,
				currency: "usd",
				paidAt: AT,
				planName: "Medium",
				serverName: SERVER_NAME,
				serverUrl: SERVER,
			}),
	},
	{
		name: "subscription-canceled",
		render: () =>
			renderSubscriptionCanceled({
				billingUrl: `${SERVER}/settings`,
				endsAt: LATER,
				serverName: SERVER_NAME,
			}),
	},
	{
		name: "payment-failed",
		render: () =>
			renderPaymentFailed({
				billingUrl: `${SERVER}/settings`,
				serverName: SERVER_NAME,
			}),
	},
	{
		name: "trial-hours-low",
		render: () =>
			renderTrialHoursLow({
				hoursLeft: 1.5,
				serverName: SERVER_NAME,
				upgradeUrl: `${SERVER}/settings`,
			}),
	},
	{
		name: "trial-hours-used-up",
		render: () =>
			renderTrialHoursLow({
				hoursLeft: 0,
				serverName: SERVER_NAME,
				upgradeUrl: `${SERVER}/settings`,
			}),
	},
	{
		name: "trial-ended",
		render: () =>
			renderTrialEnded({
				planName: "Medium",
				serverName: SERVER_NAME,
				serverUrl: SERVER,
			}),
	},
	{
		name: "idle-server-deletion",
		render: () =>
			renderIdleServerDeletion({
				deletionAt: LATER,
				serverName: SERVER_NAME,
				serverUrl: SERVER,
			}),
	},
	{
		name: "plan-retired",
		render: () =>
			renderPlanRetired({
				planName: "Small (2023)",
				serverName: SERVER_NAME,
				settingsUrl: `${SERVER}/settings`,
				successorPlanName: "Small",
			}),
	},
	{
		name: "price-change",
		render: () =>
			renderPriceChange({
				effectiveAt: LATER,
				lines: [
					{
						label: "Server plan",
						next: "US$13.50 a month",
						now: "US$12.00 a month",
					},
					{
						label: "Static IP",
						next: "US$2.00 a month",
						now: "US$1.50 a month",
					},
				],
				serverName: SERVER_NAME,
				settingsUrl: `${SERVER}/settings`,
			}),
	},
	{
		name: "server-notification",
		render: () =>
			renderServerNotification({
				eventLabel: "Server crashed",
				message: "The game process stopped unexpectedly and was restarted.",
				occurredAt: AT,
				panelUrl: SERVER,
				serverName: SERVER_NAME,
			}),
	},
	{
		name: "channel-disabled",
		render: () =>
			renderChannelDisabled({
				channelLabel: "Discord webhook",
				lastError: "Discord answered 404 Unknown Webhook",
				serverName: SERVER_NAME,
				settingsUrl: `${SERVER}/settings`,
			}),
	},
];
