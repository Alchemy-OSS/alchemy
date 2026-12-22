import { renderAccountDeleted } from "./templates/account-deleted";
import { renderEmailChangeNotice } from "./templates/email-change-notice";
import { renderEmailChangeVerify } from "./templates/email-change-verify";
import { renderMagicLink } from "./templates/magic-link";
import { renderNewSignIn } from "./templates/new-sign-in";
import { renderPasskeyChanged } from "./templates/passkey-changed";
import { renderPasswordChanged } from "./templates/password-changed";
import { renderPasswordReset } from "./templates/password-reset";
import { renderSignInOtp } from "./templates/sign-in-otp";
import { renderTwoFactorOtp } from "./templates/two-factor-otp";
import { renderTwoStepChanged } from "./templates/two-step-changed";
import { renderVerifyEmail } from "./templates/verify-email";
import { renderVerifyEmailOtp } from "./templates/verify-email-otp";

/**
 * The mail of each Better Auth flow: one renderer per flow, so a new flow
 * cannot fall back to an unrelated message. Keys follow Better Auth's
 * callback names.
 */
export const AUTH_EMAILS = {
	/** `deleteUser` purge done (the API's 14 day grace, not Better Auth's). */
	accountDeleted: renderAccountDeleted,
	/** An email change was requested (`emailChangePlugin`), to the old address. */
	changeEmailNotice: renderEmailChangeNotice,
	/** The link of an email change (`emailChangePlugin`), to the new address. */
	changeEmailVerify: renderEmailChangeVerify,
	/** `magicLink({ sendMagicLink })`. */
	magicLink: renderMagicLink,
	/** After a sign-in from an unknown device. */
	newSignIn: renderNewSignIn,
	/** After a passkey was added or deleted. */
	passkeyChanged: renderPasskeyChanged,
	/** After `/change-password` or `/reset-password`. */
	passwordChanged: renderPasswordChanged,
	/** `emailAndPassword.sendResetPassword`. */
	resetPassword: renderPasswordReset,
	/** `emailOTP({ sendVerificationOTP })` with type "sign-in". */
	signInOtp: renderSignInOtp,
	/** `twoFactor({ otpOptions: { sendOTP } })`. */
	twoFactorOtp: renderTwoFactorOtp,
	/** After two-step sign-in changed, or an admin's was reset. */
	twoStepChanged: renderTwoStepChanged,
	/** `emailVerification.sendVerificationEmail`. */
	verifyEmail: renderVerifyEmail,
	/** `emailOTP({ sendVerificationOTP })` with type "email-verification". */
	verifyEmailOtp: renderVerifyEmailOtp,
} as const;

export type AuthEmail = keyof typeof AUTH_EMAILS;
