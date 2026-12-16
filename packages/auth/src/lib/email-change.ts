import { createHash, randomBytes } from "node:crypto";
import {
	ACCOUNT_SECURITY_PATH,
	EMAIL_CHANGE_CONFIRM_PATH,
	EMAIL_CHANGE_ERROR_CODES,
	EMAIL_CHANGE_PATH,
	EMAIL_CHANGE_RESULT_PARAM,
	EMAIL_CHANGE_TTL_MINUTES,
	EmailChangeInputSchema,
	type EmailChangeResult,
	SECURITY_OPTIONS_PATH,
	type SecurityOptionsDto,
} from "@alchemy/shared/account-security";
import type { BetterAuthPlugin } from "better-auth";
import {
	APIError,
	createAuthEndpoint,
	getSessionFromCtx,
	sensitiveSessionMiddleware,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";

import {
	type AccountEmails,
	emailChangeIdentifier,
	sendInBackground,
} from "./account-emails";

/**
 * Changing the account's email address. Better Auth's own `/change-email`
 * stays off: it asks for no password, its link signs in whoever opens it
 * (past two-factor), and the link cannot be taken back.
 *
 * Here the request needs the password, a notice goes to the current
 * address, and the address changes once the link sent to the new one is
 * opened. The link works once, for an hour, and stops working when a newer
 * change is requested or the password changes. It never signs anyone in.
 */

/** Change requests per IP per window (password guesses, mail bombing). */
export const EMAIL_CHANGE_LIMIT = { max: 5, window: 15 * 60 } as const;

export interface EmailChangeEvent {
	type: "account.email_change_requested" | "account.email_changed";
	userId: string;
}

export interface EmailChangeOptions {
	/** Absent when no mail can be sent: changes are then refused. */
	emails: AccountEmails | undefined;
	/** The address was changed (revoke what was mailed to the old one). */
	onEmailChanged: (userId: string) => Promise<void>;
	onEvent: (
		event: EmailChangeEvent,
		headers: Headers | undefined
	) => Promise<void>;
	/** Web origin; the link lands on its security page. */
	webOrigin: string;
}

/** A pending change as stored: the link's hash, never the link. */
const PendingSchema = z.object({ hash: z.string(), newEmail: z.string() });
type Pending = z.infer<typeof PendingSchema>;

const TOKEN_BYTES = 32;
const TOKEN_SEPARATOR = ".";

function sha256(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

function parsePending(value: string | undefined): Pending | null {
	try {
		return PendingSchema.parse(JSON.parse(value ?? ""));
	} catch {
		return null;
	}
}

export function emailChangePlugin(options: EmailChangeOptions) {
	const { emails, onEmailChanged, onEvent, webOrigin } = options;
	const landing = (result: EmailChangeResult) =>
		`${webOrigin}${ACCOUNT_SECURITY_PATH}?${EMAIL_CHANGE_RESULT_PARAM}=${result}`;

	const securityOptions = createAuthEndpoint(
		SECURITY_OPTIONS_PATH,
		{ method: "GET", use: [sensitiveSessionMiddleware] },
		async (ctx) => {
			const account = await ctx.context.internalAdapter.findCredentialAccount(
				ctx.context.session.user.id
			);
			return ctx.json<SecurityOptionsDto>({
				emailChange: Boolean(emails),
				hasPassword: Boolean(account?.password),
			});
		}
	);

	const requestEmailChange = createAuthEndpoint(
		EMAIL_CHANGE_PATH,
		{
			body: EmailChangeInputSchema,
			method: "POST",
			use: [sensitiveSessionMiddleware],
		},
		async (ctx) => {
			if (!emails) {
				throw new APIError("BAD_REQUEST", {
					code: EMAIL_CHANGE_ERROR_CODES.unavailable,
					message: "Email is not set up here, so addresses can't be changed",
				});
			}
			const { user } = ctx.context.session;
			const { internalAdapter, password: passwords } = ctx.context;
			const account = await internalAdapter.findCredentialAccount(user.id);
			if (!account?.password) {
				throw new APIError("BAD_REQUEST", {
					code: EMAIL_CHANGE_ERROR_CODES.passwordNotSet,
					message: "Set a password before you change your email",
				});
			}
			const valid = await passwords.verify({
				hash: account.password,
				password: ctx.body.password,
			});
			if (!valid) {
				throw new APIError("BAD_REQUEST", {
					code: "INVALID_PASSWORD",
					message: "Invalid password",
				});
			}
			const { newEmail } = ctx.body;
			if (newEmail === user.email.toLowerCase()) {
				throw new APIError("BAD_REQUEST", {
					code: EMAIL_CHANGE_ERROR_CODES.unchanged,
					message: "That is already your email",
				});
			}

			const secret = randomBytes(TOKEN_BYTES).toString("base64url");
			const identifier = emailChangeIdentifier(user.id);
			// One pending change per account: a newer one replaces the older.
			await internalAdapter.deleteVerificationByIdentifier(identifier);
			await internalAdapter.createVerificationValue({
				expiresAt: new Date(Date.now() + EMAIL_CHANGE_TTL_MINUTES * 60_000),
				identifier,
				value: JSON.stringify({
					hash: sha256(secret),
					newEmail,
				} satisfies Pending),
			});
			await onEvent(
				{ type: "account.email_change_requested", userId: user.id },
				ctx.headers
			);

			// Someone else's address gets no link, and the answer does not say
			// so: it must not tell who has an account.
			const taken = await internalAdapter.findUserByEmail(newEmail);
			const token = `${user.id}${TOKEN_SEPARATOR}${secret}`;
			const url = new URL(
				`${ctx.context.baseURL}${EMAIL_CHANGE_CONFIRM_PATH}?token=${token}`
			).toString();
			sendInBackground("email change", async () => {
				// The notice first: without it the link is never sent, so no
				// address changes behind its owner's back.
				await emails.emailChangeNotice({
					newEmail,
					requestedAt: new Date(),
					user: { email: user.email, name: user.name },
				});
				if (!taken) {
					await emails.emailChangeVerify({
						expiresInMinutes: EMAIL_CHANGE_TTL_MINUTES,
						name: user.name,
						to: newEmail,
						url,
					});
				}
			});
			return ctx.json({ status: true });
		}
	);

	const confirmEmailChange = createAuthEndpoint(
		EMAIL_CHANGE_CONFIRM_PATH,
		{ method: "GET", query: z.object({ token: z.string().max(256) }) },
		async (ctx) => {
			const { internalAdapter } = ctx.context;
			const [userId = "", secret = ""] = ctx.query.token.split(TOKEN_SEPARATOR);
			const identifier = emailChangeIdentifier(userId);
			// Checked before it is consumed, so a made-up link cannot cancel a
			// real change.
			const row = await internalAdapter.findVerificationValue(identifier);
			const pending = parsePending(row?.value);
			if (!pending || pending.hash !== sha256(secret)) {
				throw ctx.redirect(landing("invalid"));
			}
			const consumed =
				await internalAdapter.consumeVerificationValue(identifier);
			if (consumed?.value !== row?.value) {
				throw ctx.redirect(landing("invalid"));
			}
			const { newEmail } = pending;
			// Someone may have signed up with the address in the meantime.
			if (await internalAdapter.findUserByEmail(newEmail)) {
				throw ctx.redirect(landing("invalid"));
			}
			const updated = await internalAdapter.updateUser(userId, {
				email: newEmail,
				emailVerified: true,
			});
			if (!updated) {
				throw ctx.redirect(landing("invalid"));
			}
			await onEmailChanged(userId);
			await onEvent({ type: "account.email_changed", userId }, ctx.headers);
			// The cookie carries a copy of the user for a few minutes: renew it
			// when this browser is signed in to the account. Otherwise nobody is
			// signed in.
			const session = await getSessionFromCtx(ctx);
			if (session?.user.id === userId) {
				await setSessionCookie(ctx, {
					session: session.session,
					user: { ...session.user, email: newEmail, emailVerified: true },
				});
			}
			throw ctx.redirect(landing("done"));
		}
	);

	return {
		endpoints: { confirmEmailChange, requestEmailChange, securityOptions },
		id: "alchemy-email-change",
		rateLimit: [
			{
				...EMAIL_CHANGE_LIMIT,
				pathMatcher: (path: string) => path === EMAIL_CHANGE_PATH,
			},
		],
	} satisfies BetterAuthPlugin;
}
