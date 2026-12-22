import type { EmailBrand } from "../components/brand";
import type { RenderedEmail } from "../lib/render";
import { renderAccountDeleted } from "../templates/account-deleted";
import { renderAccountDeletionScheduled } from "../templates/account-deletion-scheduled";
import { renderChannelDisabled } from "../templates/channel-disabled";
import { renderEmailChangeNotice } from "../templates/email-change-notice";
import { renderEmailChangeVerify } from "../templates/email-change-verify";
import { renderFlexCreditLow } from "../templates/flex-credit-low";
import { renderIdleServerDeletion } from "../templates/idle-server-deletion";
import { renderMagicLink } from "../templates/magic-link";
import { renderNewSignIn } from "../templates/new-sign-in";
import { renderOperatorAlert } from "../templates/operator-alert";
import { renderOwnershipTransfer } from "../templates/ownership-transfer";
import { renderPasskeyChanged } from "../templates/passkey-changed";
import { renderPasswordChanged } from "../templates/password-changed";
import { renderPasswordReset } from "../templates/password-reset";
import { renderPaymentFailed } from "../templates/payment-failed";
import { renderPaymentReceived } from "../templates/payment-received";
import { renderPlanRetired } from "../templates/plan-retired";
import { renderPriceChange } from "../templates/price-change";
import { renderServerInvite } from "../templates/server-invite";
import { renderServerNotification } from "../templates/server-notification";
import { renderSignInOtp } from "../templates/sign-in-otp";
import { renderStaticIpNotice } from "../templates/static-ip-notice";
import { renderSubscriptionCanceled } from "../templates/subscription-canceled";
import { renderTrialEnded } from "../templates/trial-ended";
import { renderTrialHoursLow } from "../templates/trial-hours-low";
import { renderTwoFactorOtp } from "../templates/two-factor-otp";
import { renderTwoStepChanged } from "../templates/two-step-changed";
import { renderUnpaidServerWarning } from "../templates/unpaid-server-warning";
import { renderVerifyEmail } from "../templates/verify-email";
import { renderVerifyEmailOtp } from "../templates/verify-email-otp";
import { renderWelcome } from "../templates/welcome";

/**
 * Sample props of every template, for the tests and the preview PNGs. Links
 * point at the real site; the only address used is SES's success simulator.
 * Plan and add-on prices are today's catalog prices (Medium $42.99 a month).
 */
const SITE = "https://alchemy.titan.tf";
const SERVER = `${SITE}/servers/6757a1c2e4b0f3a9d1c8e2f4`;
const SETTINGS = `${SERVER}/settings`;
const SECURITY = `${SITE}/account/security`;
const AT = new Date("2026-12-06T06:05:00Z");
const LATER = new Date("2026-12-20T00:00:00Z");
const NAME = "Sam";
/** Today's price of the Static IP add-on, as `staticIpPriceText()` states it. */
const STATIC_IP_PRICE = "0.7 cents per hour (at most $4.99 a month)";
const SERVER_NAME = "Friday Survival";

export interface EmailSample {
	/** The main link of the email, which the plain text must carry too. */
	actionUrl: string | null;
	/** Values the email must show (names, codes, dates, amounts). */
	expects: readonly string[];
	/** The template name, also the PNG file name. */
	name: string;
	/** Renders with Alchemy's brand, or `brand` (white-label tests). */
	render: (brand?: EmailBrand) => Promise<RenderedEmail>;
}

/** Opaque one-time tokens shaped like the ones the API issues; none is live. */
const VERIFY_URL = `${SITE}/api/auth/verify-email?token=q7Hd2LxV9mRt4WcK8pZs`;
const MAGIC_URL = `${SITE}/api/auth/magic-link/verify?token=Nw3Fj8QeT1yUb6KxRz5A`;
const RESET_URL = `${SITE}/reset-password?token=Xb4nP9sK2vQe7LmT1rYc`;
const INVITE_URL = `${SITE}/invite/f3Kq9Vx2Lm7Rt8WcZp4DhJ6sNa1Ye0Bu5Gi2Oo7Tk`;

export const EMAIL_SAMPLES: readonly EmailSample[] = [
	{
		actionUrl: VERIFY_URL,
		expects: ["Hey Sam,", "Verify email", "1 hour"],
		name: "verify-email",
		render: (brand) =>
			renderVerifyEmail({ brand, name: NAME, verifyUrl: VERIFY_URL }),
	},
	{
		actionUrl: null,
		expects: ["482913", "10 minutes"],
		name: "verify-email-otp",
		render: (brand) =>
			renderVerifyEmailOtp({ brand, code: "482913", name: NAME }),
	},
	{
		actionUrl: null,
		expects: ["731205", "Hey there,", "5 minutes"],
		name: "sign-in-otp",
		render: (brand) => renderSignInOtp({ brand, code: "731205" }),
	},
	{
		actionUrl: MAGIC_URL,
		expects: ["Sign in", "5 minutes"],
		name: "magic-link",
		render: (brand) => renderMagicLink({ brand, signInUrl: MAGIC_URL }),
	},
	{
		actionUrl: null,
		expects: ["150946", "Hey Sam,"],
		name: "two-factor-otp",
		render: (brand) =>
			renderTwoFactorOtp({ brand, code: "150946", name: NAME }),
	},
	{
		actionUrl: RESET_URL,
		expects: ["Choose a new password", "1 hour", "signs out every device"],
		name: "password-reset",
		render: (brand) =>
			renderPasswordReset({ brand, name: NAME, resetUrl: RESET_URL }),
	},
	{
		actionUrl: SECURITY,
		expects: ["6 December 2026", "Delete the passkey"],
		name: "passkey-changed",
		render: (brand) =>
			renderPasskeyChanged({
				brand,
				change: "added",
				changedAt: AT,
				name: NAME,
				securityUrl: SECURITY,
			}),
	},
	{
		actionUrl: SECURITY,
		expects: ["6 December 2026"],
		name: "password-changed",
		render: (brand) =>
			renderPasswordChanged({
				brand,
				changedAt: AT,
				name: NAME,
				securityUrl: SECURITY,
			}),
	},
	{
		actionUrl: SECURITY,
		expects: ["6 December 2026"],
		name: "two-step-changed",
		render: (brand) =>
			renderTwoStepChanged({
				brand,
				change: "enabled",
				changedAt: AT,
				name: NAME,
				securityUrl: SECURITY,
			}),
	},
	{
		actionUrl: VERIFY_URL,
		expects: ["Confirm new email", "1 hour"],
		name: "email-change-verify",
		render: (brand) =>
			renderEmailChangeVerify({ brand, name: NAME, verifyUrl: VERIFY_URL }),
	},
	{
		actionUrl: SECURITY,
		expects: ["su***@simulator.amazonses.com"],
		name: "email-change-notice",
		render: (brand) =>
			renderEmailChangeNotice({
				brand,
				name: NAME,
				newEmail: "success@simulator.amazonses.com",
				requestedAt: AT,
				securityUrl: SECURITY,
			}),
	},
	{
		actionUrl: SECURITY,
		expects: ["Chrome on Windows", "203.0.113.24"],
		name: "new-sign-in",
		render: (brand) =>
			renderNewSignIn({
				brand,
				device: "Chrome on Windows",
				ipAddress: "203.0.113.24",
				name: NAME,
				securityUrl: SECURITY,
				signedInAt: AT,
			}),
	},
	{
		actionUrl: null,
		expects: ["6 December 2026", "Hey Sam,"],
		name: "account-deleted",
		render: (brand) =>
			renderAccountDeleted({ brand, deletedAt: AT, name: NAME }),
	},
	{
		actionUrl: `${SITE}/deploy`,
		expects: ["Start a server"],
		name: "welcome",
		render: (brand) =>
			renderWelcome({ brand, name: NAME, startUrl: `${SITE}/deploy` }),
	},
	{
		actionUrl: INVITE_URL,
		expects: ["Alex", SERVER_NAME, "7 days"],
		name: "server-invite",
		render: (brand) =>
			renderServerInvite({
				acceptUrl: INVITE_URL,
				brand,
				inviterName: "Alex",
				serverName: SERVER_NAME,
			}),
	},
	{
		actionUrl: SETTINGS,
		expects: [
			"Alex",
			SERVER_NAME,
			"7 days",
			"Nothing changes until you accept",
		],
		name: "ownership-transfer",
		render: (brand) =>
			renderOwnershipTransfer({
				brand,
				ownerName: "Alex",
				serverName: SERVER_NAME,
				settingsUrl: SETTINGS,
			}),
	},
	{
		actionUrl: `${SITE}/account/data`,
		expects: ["20 December 2026", "Keep my account"],
		name: "account-deletion-scheduled",
		render: (brand) =>
			renderAccountDeletionScheduled({
				brand,
				cancelUrl: `${SITE}/account/data`,
				name: NAME,
				purgeAt: LATER,
			}),
	},
	{
		actionUrl: SERVER,
		expects: [SERVER_NAME, "Medium", "$42.99"],
		name: "payment-received",
		render: (brand) =>
			renderPaymentReceived({
				amountCents: 4299,
				brand,
				currency: "usd",
				paidAt: AT,
				planName: "Medium",
				serverName: SERVER_NAME,
				serverUrl: SERVER,
			}),
	},
	{
		actionUrl: SETTINGS,
		expects: [SERVER_NAME, "20 December 2026"],
		name: "subscription-canceled",
		render: (brand) =>
			renderSubscriptionCanceled({
				billingUrl: SETTINGS,
				brand,
				endsAt: LATER,
				serverName: SERVER_NAME,
			}),
	},
	{
		actionUrl: SETTINGS,
		expects: [SERVER_NAME, "paused"],
		name: "payment-failed",
		render: (brand) =>
			renderPaymentFailed({
				billingUrl: SETTINGS,
				brand,
				serverName: SERVER_NAME,
			}),
	},
	{
		actionUrl: `${SITE}/account/wallet`,
		expects: [SERVER_NAME, "about 2 more hours"],
		name: "flex-credit-low",
		render: (brand) =>
			renderFlexCreditLow({
				brand,
				creditsUrl: `${SITE}/account/wallet`,
				hoursLeft: 2,
				serverName: SERVER_NAME,
			}),
	},
	{
		actionUrl: SETTINGS,
		expects: [SERVER_NAME, "1.5 free hours"],
		name: "trial-hours-low",
		render: (brand) =>
			renderTrialHoursLow({
				brand,
				hoursLeft: 1.5,
				serverName: SERVER_NAME,
				upgradeUrl: SETTINGS,
			}),
	},
	{
		actionUrl: SETTINGS,
		expects: [SERVER_NAME, "used up"],
		name: "trial-hours-used-up",
		render: (brand) =>
			renderTrialHoursLow({
				brand,
				hoursLeft: 0,
				serverName: SERVER_NAME,
				upgradeUrl: SETTINGS,
			}),
	},
	{
		actionUrl: SERVER,
		expects: [SERVER_NAME, "Medium"],
		name: "trial-ended",
		render: (brand) =>
			renderTrialEnded({
				brand,
				planName: "Medium",
				serverName: SERVER_NAME,
				serverUrl: SERVER,
			}),
	},
	{
		actionUrl: SERVER,
		expects: [SERVER_NAME, "20 December 2026", "Wake it once"],
		name: "idle-server-deletion",
		render: (brand) =>
			renderIdleServerDeletion({
				brand,
				deletionAt: LATER,
				serverName: SERVER_NAME,
				serverUrl: SERVER,
			}),
	},
	{
		actionUrl: SETTINGS,
		expects: [SERVER_NAME, "Small (2023)", "Small"],
		name: "plan-retired",
		render: (brand) =>
			renderPlanRetired({
				brand,
				planName: "Small (2023)",
				serverName: SERVER_NAME,
				settingsUrl: SETTINGS,
				successorPlanName: "Small",
			}),
	},
	{
		actionUrl: SETTINGS,
		expects: [SERVER_NAME, "$42.99 now", "$45.99 from"],
		name: "price-change",
		render: (brand) =>
			renderPriceChange({
				brand,
				effectiveAt: LATER,
				lines: [
					{
						label: "Medium plan, per month",
						next: "$45.99",
						now: "$42.99",
					},
				],
				noticeDays: 30,
				serverName: SERVER_NAME,
				settingsUrl: SETTINGS,
			}),
	},
	{
		actionUrl: SERVER,
		expects: [SERVER_NAME, "Server crashed", "restarted"],
		name: "server-notification",
		render: (brand) =>
			renderServerNotification({
				brand,
				eventLabel: "Server crashed",
				message: "The game process stopped unexpectedly and was restarted.",
				occurredAt: AT,
				panelUrl: SERVER,
				serverName: SERVER_NAME,
				severity: "critical",
			}),
	},
	{
		actionUrl: SETTINGS,
		expects: [SERVER_NAME, "Discord webhook", "404 Unknown Webhook"],
		name: "channel-disabled",
		render: (brand) =>
			renderChannelDisabled({
				brand,
				channelLabel: "Discord webhook",
				lastError: "Discord answered 404 Unknown Webhook",
				serverName: SERVER_NAME,
				settingsUrl: SETTINGS,
			}),
	},
	{
		actionUrl: SETTINGS,
		expects: [SERVER_NAME, "2026-12-20", "30 days"],
		name: "unpaid-server-warning",
		render: (brand) =>
			renderUnpaidServerWarning({
				backupRetentionDays: 30,
				brand,
				deletionAt: LATER,
				payUrl: SETTINGS,
				serverName: SERVER_NAME,
			}),
	},
	{
		actionUrl: `${SITE}/servers`,
		expects: [
			SERVER_NAME,
			"Creative Sandbox",
			"2026-12-20",
			"0.7 cents per hour",
		],
		name: "static-ip-notice",
		render: (brand) =>
			renderStaticIpNotice({
				brand,
				mode: "usage",
				priceText: STATIC_IP_PRICE,
				serverNames: [SERVER_NAME, "Creative Sandbox"],
				settingsUrl: `${SITE}/servers`,
				startsAt: LATER,
			}),
	},
	{
		actionUrl: `${SITE}/servers`,
		expects: [SERVER_NAME, "2026-12-20", "wake-on-connect"],
		name: "static-ip-notice-subscription",
		render: (brand) =>
			renderStaticIpNotice({
				brand,
				mode: "subscription",
				priceText: STATIC_IP_PRICE,
				serverNames: [SERVER_NAME],
				settingsUrl: `${SITE}/servers`,
				startsAt: LATER,
			}),
	},
	{
		actionUrl: null,
		expects: ["servers: 46 of 50", "limit-increase ticket", "ADMIN_EMAILS"],
		name: "operator-alert",
		render: (brand) =>
			renderOperatorAlert({
				brand,
				message:
					"These Hetzner account limits are nearly used up (creates are refused at 90%):\n\nservers: 46 of 50 (92%, critical)\nprimary_ips: 41 of 50 (82%, warning)\n\nOpen a limit-increase ticket in the Hetzner console.",
				title: "Hetzner capacity alert: raise the account limits",
			}),
	},
];
