import {
	claimTotpCode,
	clearAttempts,
	confirmSession,
	hasMethod,
	recoveryCodesLeft,
	replaceRecoveryCodes,
	sessionProof,
	staffDeadline,
	staffMethods,
	staffPolicy,
	takeActionConfirmation,
	takeAttempt,
	takeRecoveryCode,
} from "@alchemy/db/staff-store";
import {
	type AccountAuditEventType,
	TOTP_DIGITS,
	TOTP_PERIOD_SECONDS,
} from "@alchemy/shared/account-security";
import {
	isStaffUser,
	STAFF_ACTION_CONFIRM_MINUTES,
	STAFF_ACTIONS,
	STAFF_ERROR_CODES,
	STEP_UP_ERROR_CODES,
	STEP_UP_PATHS,
	type StaffStatusDto,
	StepUpPasskeyInputSchema,
	StepUpRecoveryInputSchema,
	StepUpTotpInputSchema,
} from "@alchemy/shared/staff-sign-in";
import { base64 } from "@better-auth/utils/base64";
import { createOTP } from "@better-auth/utils/otp";
import {
	type AuthenticationResponseJSON,
	type AuthenticatorTransportFuture,
	generateAuthenticationOptions,
	verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import {
	APIError,
	createAuthEndpoint,
	sensitiveSessionMiddleware,
} from "better-auth/api";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { z } from "zod";

import {
	confirmFirst,
	mailTwoStepChange,
	type PersonRow,
	refuse,
	type StepUpHookOptions,
	stepUpHooks,
} from "./step-up-hooks";

/**
 * Admin sign-in (#119): what a session has to prove before the admin area
 * and its critical actions open, on top of Better Auth's own two-factor and
 * passkey plugins.
 *
 * - `/step-up/*` are the ways to "confirm it's you" inside a session.
 * - A sign-in with a passkey or a second factor proves the session. A
 *   password alone, or a trusted device, does not.
 * - An admin changing their own ways in confirms every single change.
 *
 * What is proved is stored by `@alchemy/db/staff-store`; the API's guards
 * read it from there. For everyone who is not an admin nothing changes.
 */

/** Requests per IP to all of `/step-up/*`; wrong codes have their own limit. */
export const STEP_UP_LIMIT = { max: 60, window: 60 } as const;

export interface StepUpEvent {
	metadata?: Record<string, unknown>;
	type: Extract<
		AccountAuditEventType,
		| "account.identity_check_failed"
		| "account.identity_confirmed"
		| "account.recovery_codes_created"
	>;
	userId: string;
}

export interface StepUpOptions extends StepUpHookOptions {
	onEvent: (event: StepUpEvent, headers: Headers | undefined) => Promise<void>;
	/** The web app's address: the site the passkeys belong to. */
	webOrigin: string;
}

interface TwoFactorRow {
	backupCodes: string;
	id: string;
	secret: string;
}

interface PasskeyRow {
	counter: number;
	credentialID: string;
	id: string;
	publicKey: string;
	transports?: string | null;
	userId: string;
}

const BackupCodesSchema = z.array(z.string());

function transportsOf(row: PasskeyRow) {
	return row.transports?.split(",") as
		| AuthenticatorTransportFuture[]
		| undefined;
}

function findTwoFactor(ctx: GenericEndpointContext, userId: string) {
	return ctx.context.adapter.findOne<TwoFactorRow>({
		model: "twoFactor",
		where: [{ field: "userId", value: userId }],
	});
}

/** Better Auth's backup codes of a user; none when they cannot be read. */
async function backupCodes(
	ctx: GenericEndpointContext,
	row: TwoFactorRow | null
): Promise<string[]> {
	if (!row?.backupCodes) {
		return [];
	}
	try {
		const text = await symmetricDecrypt({
			data: row.backupCodes,
			key: ctx.context.secretConfig,
		});
		return BackupCodesSchema.parse(JSON.parse(text));
	} catch {
		return [];
	}
}

/** Use up one of Better Auth's backup codes, once even in parallel. */
async function takeBackupCode(
	ctx: GenericEndpointContext,
	userId: string,
	code: string
): Promise<boolean> {
	const row = await findTwoFactor(ctx, userId);
	const codes = await backupCodes(ctx, row);
	if (!(row && codes.includes(code))) {
		return false;
	}
	const updated = await ctx.context.adapter.incrementOne<TwoFactorRow>({
		increment: {},
		model: "twoFactor",
		set: {
			backupCodes: await symmetricEncrypt({
				data: JSON.stringify(codes.filter((item) => item !== code)),
				key: ctx.context.secretConfig,
			}),
		},
		where: [
			{ field: "id", value: row.id },
			{ field: "backupCodes", value: row.backupCodes },
		],
	});
	return updated !== null;
}

function passkeyChallengeOf(sessionId: string): string {
	return `step-up-passkey:${sessionId}`;
}

export function stepUpPlugin(options: StepUpOptions) {
	const { adminEmails, emails, onEvent } = options;
	const site = new URL(options.webOrigin);

	interface Current {
		session: { id: string };
		user: PersonRow;
	}

	/** The caller, when they are an admin with something to confirm with. */
	const requireStaff = async ({ session, user }: Current) => {
		if (!isStaffUser(adminEmails, user)) {
			throw new APIError("FORBIDDEN", {
				code: STEP_UP_ERROR_CODES.notStaff,
				message: "Only Alchemy admins confirm this way",
			});
		}
		const methods = await staffMethods(user.id);
		if (!hasMethod(methods)) {
			throw new APIError("FORBIDDEN", {
				code: STAFF_ERROR_CODES.methodRequired,
				message: "Set up an authenticator app or a passkey first",
			});
		}
		return { methods, who: { sessionId: session.id, userId: user.id } };
	};

	/** A code may be checked: at most a few tries in a while. */
	const countTry = async (userId: string) => {
		const retryAfterSeconds = await takeAttempt(userId);
		if (retryAfterSeconds > 0) {
			const minutes = Math.ceil(retryAfterSeconds / 60);
			throw new APIError("TOO_MANY_REQUESTS", {
				code: STEP_UP_ERROR_CODES.locked,
				details: { retryAfterSeconds },
				message: `Too many wrong codes. Try again in ${minutes} min`,
			});
		}
	};

	const fail = async (
		ctx: { headers?: Headers },
		userId: string,
		method: string,
		message: string
	): Promise<never> => {
		await onEvent(
			{
				metadata: { method },
				type: "account.identity_check_failed",
				userId,
			},
			ctx.headers
		);
		return refuse(STEP_UP_ERROR_CODES.failed, message);
	};

	const succeed = async (
		ctx: { headers?: Headers },
		who: { sessionId: string; userId: string },
		method: string,
		action: string | undefined
	) => {
		await confirmSession(who, action);
		await onEvent(
			{
				metadata: { method, ...(action ? { action } : {}) },
				type: "account.identity_confirmed",
				userId: who.userId,
			},
			ctx.headers
		);
	};

	const status = createAuthEndpoint(
		STEP_UP_PATHS.status,
		{ method: "GET", use: [sensitiveSessionMiddleware] },
		async (ctx) => {
			const { session, user } = ctx.context.session;
			if (!isStaffUser(adminEmails, user)) {
				return ctx.json<StaffStatusDto>({
					deadline: null,
					methods: { authenticator: false, passkey: false },
					proven: false,
					recoveryCodesLeft: 0,
					staff: false,
				});
			}
			const [methods, proof, own, row, policy] = await Promise.all([
				staffMethods(user.id),
				sessionProof({ sessionId: session.id, userId: user.id }),
				recoveryCodesLeft(user.id),
				findTwoFactor(ctx, user.id),
				staffPolicy(adminEmails),
			]);
			const backup = methods.authenticator ? await backupCodes(ctx, row) : [];
			return ctx.json<StaffStatusDto>({
				deadline: staffDeadline(policy, user.email)?.toISOString() ?? null,
				methods,
				proven: proof.proven,
				recoveryCodesLeft: own + backup.length,
				staff: true,
			});
		}
	);

	const confirmTotp = createAuthEndpoint(
		STEP_UP_PATHS.totp,
		{
			body: StepUpTotpInputSchema,
			method: "POST",
			use: [sensitiveSessionMiddleware],
		},
		async (ctx) => {
			const { methods, who } = await requireStaff(ctx.context.session);
			const row = methods.authenticator
				? await findTwoFactor(ctx, who.userId)
				: null;
			if (!row) {
				return refuse(
					STEP_UP_ERROR_CODES.failed,
					"This account has no authenticator app"
				);
			}
			await countTry(who.userId);
			const { action, code } = ctx.body;
			const secret = await symmetricDecrypt({
				data: row.secret,
				key: ctx.context.secretConfig,
			});
			const valid = await createOTP(secret, {
				digits: TOTP_DIGITS,
				period: TOTP_PERIOD_SECONDS,
			}).verify(code);
			if (!valid) {
				return await fail(ctx, who.userId, "totp", "That code is not right");
			}
			if (!(await claimTotpCode(who.userId, code))) {
				return refuse(
					STEP_UP_ERROR_CODES.codeUsed,
					"That code was already used. Wait for the next one"
				);
			}
			await clearAttempts(who.userId);
			await succeed(ctx, who, "totp", action);
			return ctx.json({ status: true });
		}
	);

	const confirmRecovery = createAuthEndpoint(
		STEP_UP_PATHS.recovery,
		{
			body: StepUpRecoveryInputSchema,
			method: "POST",
			use: [sensitiveSessionMiddleware],
		},
		async (ctx) => {
			const { who } = await requireStaff(ctx.context.session);
			await countTry(who.userId);
			const { action, code } = ctx.body;
			const taken =
				(await takeRecoveryCode(who.userId, code)) ||
				(await takeBackupCode(ctx, who.userId, code));
			if (!taken) {
				return await fail(
					ctx,
					who.userId,
					"recovery_code",
					"That recovery code is not right, or it was used before"
				);
			}
			await clearAttempts(who.userId);
			await succeed(ctx, who, "recovery_code", action);
			return ctx.json({ status: true });
		}
	);

	const passkeyOptions = createAuthEndpoint(
		STEP_UP_PATHS.passkeyOptions,
		{ method: "POST", use: [sensitiveSessionMiddleware] },
		async (ctx) => {
			const { who } = await requireStaff(ctx.context.session);
			const rows = await ctx.context.adapter.findMany<PasskeyRow>({
				model: "passkey",
				where: [{ field: "userId", value: who.userId }],
			});
			if (rows.length === 0) {
				return refuse(
					STEP_UP_ERROR_CODES.failed,
					"This account has no passkey"
				);
			}
			const request = await generateAuthenticationOptions({
				allowCredentials: rows.map((row) => ({
					id: row.credentialID,
					transports: transportsOf(row),
				})),
				rpID: site.hostname,
				userVerification: "required",
			});
			const { internalAdapter } = ctx.context;
			const identifier = passkeyChallengeOf(who.sessionId);
			await internalAdapter.deleteVerificationByIdentifier(identifier);
			await internalAdapter.createVerificationValue({
				expiresAt: new Date(Date.now() + STAFF_ACTION_CONFIRM_MINUTES * 60_000),
				identifier,
				value: request.challenge,
			});
			return ctx.json(request);
		}
	);

	const confirmPasskey = createAuthEndpoint(
		STEP_UP_PATHS.passkeyVerify,
		{
			body: StepUpPasskeyInputSchema,
			method: "POST",
			use: [sensitiveSessionMiddleware],
		},
		async (ctx) => {
			const { who } = await requireStaff(ctx.context.session);
			const response = ctx.body
				.response as unknown as AuthenticationResponseJSON;
			// Consumed whatever comes next: one challenge, one answer.
			const challenge =
				await ctx.context.internalAdapter.consumeVerificationValue(
					passkeyChallengeOf(who.sessionId)
				);
			const row = await ctx.context.adapter.findOne<PasskeyRow>({
				model: "passkey",
				where: [
					{ field: "credentialID", value: response.id },
					{ field: "userId", value: who.userId },
				],
			});
			const refused = () =>
				fail(ctx, who.userId, "passkey", "That passkey was not accepted");
			if (!(challenge && row)) {
				return await refused();
			}
			const result = await verifyAuthenticationResponse({
				credential: {
					counter: row.counter,
					id: row.credentialID,
					publicKey: new Uint8Array(base64.decode(row.publicKey)),
					transports: transportsOf(row),
				},
				expectedChallenge: challenge.value,
				expectedOrigin: site.origin,
				expectedRPID: site.hostname,
				requireUserVerification: true,
				response,
			}).catch(() => null);
			if (!result?.verified) {
				return await refused();
			}
			await ctx.context.adapter.update({
				model: "passkey",
				update: { counter: result.authenticationInfo.newCounter },
				where: [{ field: "id", value: row.id }],
			});
			await succeed(ctx, who, "passkey", ctx.body.action);
			return ctx.json({ status: true });
		}
	);

	const newRecoveryCodes = createAuthEndpoint(
		STEP_UP_PATHS.recoveryCodes,
		{ method: "POST", use: [sensitiveSessionMiddleware] },
		async (ctx) => {
			const { user } = ctx.context.session;
			const { methods, who } = await requireStaff(ctx.context.session);
			const action = STAFF_ACTIONS.newRecoveryCodes;
			if (!(await takeActionConfirmation(who, action))) {
				return confirmFirst(action, methods);
			}
			const codes = await replaceRecoveryCodes(who.userId);
			await onEvent(
				{ type: "account.recovery_codes_created", userId: who.userId },
				ctx.headers
			);
			mailTwoStepChange(emails, "codes", user);
			return ctx.json({ codes });
		}
	);

	return {
		endpoints: {
			confirmWithPasskey: confirmPasskey,
			confirmWithRecoveryCode: confirmRecovery,
			confirmWithTotp: confirmTotp,
			createRecoveryCodes: newRecoveryCodes,
			stepUpPasskeyOptions: passkeyOptions,
			stepUpStatus: status,
		},
		hooks: stepUpHooks(options),
		id: "alchemy-step-up",
		rateLimit: [
			{
				...STEP_UP_LIMIT,
				pathMatcher: (path: string) => path.startsWith("/step-up/"),
			},
		],
	} satisfies BetterAuthPlugin;
}
