import {
	actionConfirmed,
	claimTotpCode,
	confirmSession,
	formatRecoveryCode,
	hasMethod,
	keepOnlyProof,
	proveSession,
	putBackActionConfirmation,
	putBackRecoveryCode,
	type StaffSession,
	sessionProof,
	staffMethods,
	takeActionConfirmation,
	takeRecoveryCode,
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
	STEP_UP_ERROR_CODES,
	type StaffMethods,
} from "@alchemy/shared/staff-sign-in";
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import {
	APIError,
	createAuthMiddleware,
	getAuthoritativeSessionFromCtx,
} from "better-auth/api";

import { type AccountEmails, sendInBackground } from "./account-emails";
import { addBackupCode } from "./backup-codes";
import { cookieSessionOnly } from "./cookie-session";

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

type TwoStepChange = "codes" | "disabled" | "enabled";

/** What a finished request of a signed-in person did to their two-step. */
function twoStepChange(
	path: string,
	sessionReplaced: boolean
): TwoStepChange | null {
	if (path === VERIFY_TOTP_PATH && sessionReplaced) {
		return "enabled";
	}
	if (path === DISABLE_TWO_FACTOR_PATH) {
		return "disabled";
	}
	return path === NEW_BACKUP_CODES_PATH ? "codes" : null;
}

/** Tell the person that a way to confirm it's them changed. */
export function mailTwoStepChange(
	emails: AccountEmails | undefined,
	change: TwoStepChange,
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

/** A confirmation a request used up before its change was made. */
interface SpentConfirmation {
	action: string;
	until: Date;
	who: StaffSession;
}

export function stepUpHooks({ adminEmails, emails }: StepUpHookOptions) {
	/** By the context a request keeps from its first hook to its last. */
	const spent = new WeakMap<object, SpentConfirmation>();

	/** Used up before the change, so two requests cannot share one. */
	const spendConfirmation = async (
		ctx: GenericEndpointContext,
		who: StaffSession,
		action: string,
		methods: StaffMethods
	) => {
		const until = await takeActionConfirmation(who, action);
		if (!until) {
			confirmFirst(action, methods);
		}
		spent.set(ctx.context, { action, until, who });
	};

	/** The change was refused after all: a wrong password, for example. */
	const giveBackConfirmation = async (ctx: GenericEndpointContext) => {
		const taken = spent.get(ctx.context);
		if (taken) {
			await putBackActionConfirmation(taken.who, taken.action, taken.until);
		}
	};

	/** An admin's own change needs its own confirmation. */
	const guardOwnChange = createAuthMiddleware(async (ctx) => {
		const current = await getAuthoritativeSessionFromCtx(ctx);
		const action = ACTION_OF_PATH[ctx.path];
		if (!(current && action && isStaffUser(adminEmails, current.user))) {
			return;
		}
		const { session, user } = current;
		const methods = await staffMethods(user.id);
		const who = { sessionId: session.id, userId: user.id };
		// Setting up the first one: the password is all there is.
		if (hasMethod(methods) && !(await actionConfirmed(who, action))) {
			confirmFirst(action, methods);
		}
		if (ctx.path === DISABLE_TWO_FACTOR_PATH && !methods.authenticator) {
			refuse(
				"TWO_FACTOR_NOT_ENABLED",
				"Two-factor authentication is not turned on"
			);
		}
		if (hasMethod(methods) && !UNFINISHED_PATHS.has(ctx.path)) {
			await spendConfirmation(ctx, who, action, methods);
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
		const action = STAFF_ACTIONS.enableTwoFactor;
		const methods = await staffMethods(user.id);
		const who = { sessionId: current?.session.id ?? "", userId: user.id };
		const adding =
			current !== null && methods.passkey && !methods.authenticator;
		if (adding && !(await actionConfirmed(who, action))) {
			confirmFirst(action, methods);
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
		if (adding) {
			await spendConfirmation(ctx, who, action, methods);
		}
	});

	/**
	 * The second step of a sign-in takes an admin's own recovery codes too.
	 * The code moves to Better Auth's backup codes, which its endpoint checks
	 * and uses up right after this, with its limits on wrong tries.
	 */
	const acceptRecoveryCode = createAuthMiddleware(async (ctx) => {
		const body = ctx.body as { code?: unknown } | undefined;
		const code =
			typeof body?.code === "string" ? formatRecoveryCode(body.code) : null;
		if (!code || (await getAuthoritativeSessionFromCtx(ctx))) {
			return;
		}
		const user = await personChecking(ctx);
		if (!(user && isStaffUser(adminEmails, user))) {
			return;
		}
		if (
			(await takeRecoveryCode(user.id, code)) &&
			!(await addBackupCode(ctx, user.id, code))
		) {
			await putBackRecoveryCode(user.id, code);
		}
		return { context: { body: { ...body, code } } };
	});

	/** What the session a request started has proved. */
	const proveNewSession = async (
		path: string,
		who: StaffSession,
		previousId: string | null
	) => {
		if (path === DISABLE_TWO_FACTOR_PATH) {
			// The same person in a new session: no more than it had proved.
			const before = { sessionId: previousId ?? "", userId: who.userId };
			if ((await sessionProof(before)).proven) {
				await proveSession(who);
			}
			await keepOnlyProof(who);
			return;
		}
		if (!PROVING_PATHS.has(path)) {
			return;
		}
		await proveSession(who);
		if (previousId && !(await staffMethods(who.userId)).passkey) {
			// Not a sign-in: the authenticator was just added, as the first method.
			await keepOnlyProof(who);
		}
	};

	/** What a finished change to an admin's own passkeys means for sessions. */
	const finishPasskeyChange = async (
		ctx: GenericEndpointContext,
		who: StaffSession
	) => {
		if (ctx.path === PASSKEY_PATHS.delete) {
			await keepOnlyProof(who);
		}
		if (ctx.path !== PASSKEY_PATHS.verifyRegistration) {
			return;
		}
		const count = await ctx.context.adapter.count({
			model: "passkey",
			where: [{ field: "userId", value: who.userId }],
		});
		const { authenticator } = await staffMethods(who.userId);
		if (count === 1 && !authenticator) {
			// The first method: its recovery codes come right after.
			await confirmSession(who, STAFF_ACTIONS.newRecoveryCodes);
			await keepOnlyProof(who);
		} else {
			await proveSession(who);
		}
	};

	/** What a finished request proved, used up and changed. */
	const afterChange = createAuthMiddleware(async (ctx) => {
		const { newSession, returned, session: previous } = ctx.context;
		if (returned instanceof Error) {
			await giveBackConfirmation(ctx);
			return;
		}
		const { path } = ctx;
		const change = twoStepChange(path, Boolean(newSession));
		if (previous && change) {
			mailTwoStepChange(emails, change, previous.user);
		}
		const user = newSession?.user ?? previous?.user;
		if (!(user && isStaffUser(adminEmails, user))) {
			return;
		}
		if (newSession) {
			await proveNewSession(
				path,
				{ sessionId: newSession.session.id, userId: user.id },
				previous?.session.id ?? null
			);
		}
		if (previous) {
			await finishPasskeyChange(ctx, {
				sessionId: previous.session.id,
				userId: user.id,
			});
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
			cookieSessionOnly(watched),
			{
				handler: guardOwnChange,
				matcher: (ctx) => Object.hasOwn(ACTION_OF_PATH, ctx.path ?? ""),
			},
			{
				handler: guardTotp,
				matcher: (ctx) => ctx.path === VERIFY_TOTP_PATH,
			},
			{
				handler: acceptRecoveryCode,
				matcher: (ctx) => ctx.path === VERIFY_BACKUP_CODE_PATH,
			},
		],
	} satisfies BetterAuthPlugin["hooks"];
}
