import {
	actionConfirmed,
	claimTotpCode,
	confirmSession,
	hasMethod,
	proveSession,
	staffMethods,
	takeActionConfirmation,
} from "@alchemy/db/staff-store";
import {
	EMAIL_CHANGE_PATH,
	PASSKEY_PATHS,
	TotpCodeSchema,
} from "@alchemy/shared/account-security";
import {
	isStaffUser,
	STAFF_ACTIONS,
	STAFF_ERROR_CODES,
	type StaffMethods,
	STEP_UP_ERROR_CODES,
} from "@alchemy/shared/staff-sign-in";
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import {
	APIError,
	createAuthMiddleware,
	getAuthoritativeSessionFromCtx,
} from "better-auth/api";

import { type AccountEmails, sendInBackground } from "./account-emails";

/**
 * Admin sign-in (#119) around Better Auth's own endpoints: what a sign-in
 * proves, and that an admin confirms every change to their own ways in.
 */

const VERIFY_TOTP_PATH = "/two-factor/verify-totp";
const VERIFY_BACKUP_CODE_PATH = "/two-factor/verify-backup-code";
const DISABLE_TWO_FACTOR_PATH = "/two-factor/disable";
const ENABLE_TWO_FACTOR_PATH = "/two-factor/enable";
const NEW_BACKUP_CODES_PATH = "/two-factor/generate-backup-codes";
/** Better Auth's cookie of a sign-in that still needs its second factor. */
const TWO_FACTOR_COOKIE = "two_factor";

/** Changes an admin confirms every time. */
const ACTION_OF_PATH: Record<string, string> = {
	[DISABLE_TWO_FACTOR_PATH]: STAFF_ACTIONS.disableTwoFactor,
	[EMAIL_CHANGE_PATH]: STAFF_ACTIONS.changeEmail,
	[ENABLE_TWO_FACTOR_PATH]: STAFF_ACTIONS.enableTwoFactor,
	[NEW_BACKUP_CODES_PATH]: STAFF_ACTIONS.newBackupCodes,
	[PASSKEY_PATHS.delete]: STAFF_ACTIONS.deletePasskey,
	[PASSKEY_PATHS.registerOptions]: STAFF_ACTIONS.addPasskey,
	[PASSKEY_PATHS.verifyRegistration]: STAFF_ACTIONS.addPasskey,
};
/** First halves of a change: the confirmation still has to cover the rest. */
const UNFINISHED_PATHS: ReadonlySet<string> = new Set([
	ENABLE_TWO_FACTOR_PATH,
	PASSKEY_PATHS.registerOptions,
]);
/** A new session from one of these came with a second factor or a passkey. */
const PROVING_PATHS: ReadonlySet<string> = new Set([
	// Turning two-factor off replaces the session that just confirmed it.
	DISABLE_TWO_FACTOR_PATH,
	PASSKEY_PATHS.signIn,
	VERIFY_BACKUP_CODE_PATH,
	VERIFY_TOTP_PATH,
]);

export interface PersonRow {
	email: string;
	emailVerified: boolean;
	id: string;
	name: string;
}

export function refuse(code: string, message: string): never {
	throw new APIError("BAD_REQUEST", { code, message });
}

export function confirmFirst(action: string, methods: StaffMethods): never {
	throw new APIError("FORBIDDEN", {
		code: STAFF_ERROR_CODES.confirmRequired,
		details: { action, methods },
		message: "Confirm it's you first",
	});
}

/** The user a two-factor check is for: signed in, or halfway a sign-in. */
async function personChecking(
	ctx: GenericEndpointContext
): Promise<PersonRow | null> {
	const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE);
	const signed = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
	if (!signed) {
		return null;
	}
	const row = await ctx.context.internalAdapter.findVerificationValue(signed);
	return row
		? ((await ctx.context.internalAdapter.findUserById(
				row.value
			)) as PersonRow | null)
		: null;
}

/** Tell the person that a way to confirm it's them changed. */
export function mailTwoStepChange(
	emails: AccountEmails | undefined,
	change: "codes" | "disabled" | "enabled",
	user: Pick<PersonRow, "email" | "name">
): void {
	if (!emails) {
		return;
	}
	sendInBackground(`two-step ${change}`, () =>
		emails.twoStepChanged({
			change,
			changedAt: new Date(),
			user: { email: user.email, name: user.name },
		})
	);
}

export interface StepUpHookOptions {
	/** ADMIN_EMAILS, lower case. Empty: nobody is an admin. */
	adminEmails: ReadonlySet<string>;
	emails: AccountEmails | undefined;
}

export function stepUpHooks({ adminEmails, emails }: StepUpHookOptions) {
	/** An admin's own change needs its own confirmation. */
	const guardOwnChange = createAuthMiddleware(async (ctx) => {
		const current = await getAuthoritativeSessionFromCtx(ctx);
		const action = ACTION_OF_PATH[ctx.path];
		if (!(current && action && isStaffUser(adminEmails, current.user))) {
			return;
		}
		const { session, user } = current;
		const methods = await staffMethods(user.id);
		if (!hasMethod(methods)) {
			// Setting up the first one: the password is all there is.
			return;
		}
		const who = { sessionId: session.id, userId: user.id };
		if (!(await actionConfirmed(who, action))) {
			confirmFirst(action, methods);
		}
	});

	/**
	 * Before an authenticator code is checked by Better Auth itself: an admin
	 * uses each code once, and adds an authenticator next to a passkey only
	 * after confirming.
	 */
	const guardTotp = createAuthMiddleware(async (ctx) => {
		const current = await getAuthoritativeSessionFromCtx(ctx);
		const user = current ? current.user : await personChecking(ctx);
		if (!(user && isStaffUser(adminEmails, user))) {
			return;
		}
		if (current) {
			const methods = await staffMethods(user.id);
			const who = { sessionId: current.session.id, userId: user.id };
			const action = STAFF_ACTIONS.enableTwoFactor;
			if (
				methods.passkey &&
				!methods.authenticator &&
				!(await actionConfirmed(who, action))
			) {
				confirmFirst(action, methods);
			}
		}
		const body = ctx.body as { code?: unknown } | undefined;
		const code = TotpCodeSchema.safeParse(body?.code);
		// Claimed before the check, so two requests cannot share one code.
		if (code.success && !(await claimTotpCode(user.id, code.data))) {
			refuse(
				STEP_UP_ERROR_CODES.codeUsed,
				"That code was already used. Wait for the next one"
			);
		}
	});

	/** What a finished request proved, used up and changed. */
	const afterChange = createAuthMiddleware(async (ctx) => {
		const { newSession, returned, session: previous } = ctx.context;
		if (returned instanceof Error) {
			return;
		}
		const { path } = ctx;
		if (previous && path === VERIFY_TOTP_PATH && newSession) {
			mailTwoStepChange(emails, "enabled", previous.user);
		}
		if (previous && path === DISABLE_TWO_FACTOR_PATH) {
			mailTwoStepChange(emails, "disabled", previous.user);
		}
		if (previous && path === NEW_BACKUP_CODES_PATH) {
			mailTwoStepChange(emails, "codes", previous.user);
		}
		const user = newSession?.user ?? previous?.user;
		if (!(user && isStaffUser(adminEmails, user))) {
			return;
		}
		if (newSession && PROVING_PATHS.has(path)) {
			await proveSession({
				sessionId: newSession.session.id,
				userId: user.id,
			});
		}
		if (!previous) {
			return;
		}
		const who = { sessionId: previous.session.id, userId: user.id };
		const action =
			path === VERIFY_TOTP_PATH
				? STAFF_ACTIONS.enableTwoFactor
				: ACTION_OF_PATH[path];
		if (action && !UNFINISHED_PATHS.has(path)) {
			await takeActionConfirmation(who, action);
		}
		if (path === PASSKEY_PATHS.verifyRegistration) {
			const count = await ctx.context.adapter.count({
				model: "passkey",
				where: [{ field: "userId", value: user.id }],
			});
			const { authenticator } = await staffMethods(user.id);
			await (count === 1 && !authenticator
				? // The first method: its recovery codes come right after.
					confirmSession(who, STAFF_ACTIONS.newRecoveryCodes)
				: proveSession(who));
		}
	});

	const watched = new Set([...Object.keys(ACTION_OF_PATH), ...PROVING_PATHS]);
	return {
		after: [
			{
				handler: afterChange,
				matcher: (ctx) => watched.has(ctx.path ?? ""),
			},
		],
		before: [
			{
				handler: guardOwnChange,
				matcher: (ctx) => Object.hasOwn(ACTION_OF_PATH, ctx.path ?? ""),
			},
			{
				handler: guardTotp,
				matcher: (ctx) => ctx.path === VERIFY_TOTP_PATH,
			},
		],
	} satisfies BetterAuthPlugin["hooks"];
}
