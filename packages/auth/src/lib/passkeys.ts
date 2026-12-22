import {
	type AccountAuditEventType,
	PASSKEY_CONFIRM_PATH,
	PASSKEY_CONFIRM_TTL_MINUTES,
	PASSKEY_ERROR_CODES,
	PASSKEY_LIMIT,
	PASSKEY_NAME_MAX,
	PASSKEY_PATHS,
	PasskeyConfirmInputSchema,
	PasskeyNameSchema,
} from "@alchemy/shared/account-security";
import { passkey } from "@better-auth/passkey";
import type { BetterAuthPlugin } from "better-auth";
import {
	APIError,
	createAuthEndpoint,
	createAuthMiddleware,
	getAuthoritativeSessionFromCtx,
	sensitiveSessionMiddleware,
} from "better-auth/api";

import { type AccountEmails, sendInBackground } from "./account-emails";
import { cookieSessionOnly } from "./cookie-session";

/**
 * Passkeys: Better Auth's own plugin, plus what it leaves open.
 *
 * - Adding or deleting one needs the password, entered in this session in
 *   the last few minutes (an account without a password needs a recent
 *   sign-in instead).
 * - A passkey signs in without the two-factor code, so the device must have
 *   checked the person (fingerprint, face or PIN): both when the passkey is
 *   made and at every sign-in.
 * - Every change is audited and mailed to the account's address.
 */

/** Password tries per IP per window. */
export const PASSKEY_CONFIRM_LIMIT = { max: 10, window: 15 * 60 } as const;
/** Sign-in attempts per IP per window, for each of the two calls. */
export const PASSKEY_SIGN_IN_LIMIT = { max: 10, window: 60 } as const;

type PasskeyChange = "added" | "deleted" | "renamed";

const CHANGE_OF_PATH: Record<string, PasskeyChange> = {
	[PASSKEY_PATHS.delete]: "deleted",
	[PASSKEY_PATHS.rename]: "renamed",
	[PASSKEY_PATHS.verifyRegistration]: "added",
};
const EVENT_OF_CHANGE = {
	added: "account.passkey_added",
	deleted: "account.passkey_deleted",
	renamed: "account.passkey_renamed",
} as const satisfies Record<PasskeyChange, AccountAuditEventType>;

/** Changes that need the password first. */
const CONFIRMED_PATHS: ReadonlySet<string> = new Set([
	PASSKEY_PATHS.delete,
	PASSKEY_PATHS.registerOptions,
	PASSKEY_PATHS.verifyRegistration,
]);
const NAMED_PATHS: ReadonlySet<string> = new Set([
	PASSKEY_PATHS.rename,
	PASSKEY_PATHS.verifyRegistration,
]);

export interface PasskeyOptions {
	emails: AccountEmails | undefined;
	onEvent: (
		event: {
			type: (typeof EVENT_OF_CHANGE)[PasskeyChange];
			userId: string;
		},
		headers: Headers | undefined
	) => Promise<void>;
	/**
	 * The web app's address. Its host is the site a passkey belongs to, and
	 * browsers on any other address cannot use it.
	 */
	webOrigin: string;
}

/** Verification row: this session entered its password just now. */
function confirmationOf(sessionId: string): string {
	return `passkey-confirm:${sessionId}`;
}

function requireUserVerified(verified: boolean | undefined): void {
	if (!verified) {
		throw new APIError("BAD_REQUEST", {
			code: PASSKEY_ERROR_CODES.notVerified,
			message: "The device did not check that it was you",
		});
	}
}

function sitePasskeys(webOrigin: string) {
	const site = new URL(webOrigin);
	return passkey({
		authentication: {
			afterVerification: ({ verification }) =>
				requireUserVerified(verification.authenticationInfo.userVerified),
		},
		// "required" twice: the sign-in page asks for no address, and the
		// device stands in for the password and the two-factor code.
		authenticatorSelection: {
			residentKey: "required",
			userVerification: "required",
		},
		origin: site.origin,
		registration: {
			afterVerification: ({ verification }) =>
				requireUserVerified(verification.registrationInfo?.userVerified),
		},
		rpID: site.hostname,
		rpName: "Alchemy",
	});
}

const confirmEndpoint = createAuthEndpoint(
	PASSKEY_CONFIRM_PATH,
	{
		body: PasskeyConfirmInputSchema,
		method: "POST",
		use: [sensitiveSessionMiddleware],
	},
	async (ctx) => {
		const { internalAdapter, password: passwords } = ctx.context;
		const { session, user } = ctx.context.session;
		const account = await internalAdapter.findCredentialAccount(user.id);
		if (!account?.password) {
			throw new APIError("BAD_REQUEST", {
				code: PASSKEY_ERROR_CODES.passwordNotSet,
				message: "This account has no password",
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
		const identifier = confirmationOf(session.id);
		await internalAdapter.deleteVerificationByIdentifier(identifier);
		await internalAdapter.createVerificationValue({
			expiresAt: new Date(Date.now() + PASSKEY_CONFIRM_TTL_MINUTES * 60_000),
			identifier,
			value: user.id,
		});
		return ctx.json({ status: true });
	}
);

/** Refuses a nameless or overlong passkey before anything is stored. */
const checkName = createAuthMiddleware((ctx) => {
	const body = ctx.body as { name?: unknown } | undefined;
	return PasskeyNameSchema.safeParse(body?.name).success
		? Promise.resolve()
		: Promise.reject(
				new APIError("BAD_REQUEST", {
					code: PASSKEY_ERROR_CODES.invalidName,
					message: `Name the passkey in at most ${PASSKEY_NAME_MAX} characters`,
				})
			);
});

/** The credential id goes into a database lookup: only a string may. */
const checkCredentialId = createAuthMiddleware((ctx) => {
	const body = ctx.body as { response?: { id?: unknown } } | undefined;
	return typeof body?.response?.id === "string"
		? Promise.resolve()
		: Promise.reject(
				new APIError("BAD_REQUEST", { message: "Invalid passkey response" })
			);
});

const requireConfirmation = createAuthMiddleware(async (ctx) => {
	const current = await getAuthoritativeSessionFromCtx(ctx);
	if (!current) {
		// The endpoint itself answers 401.
		return;
	}
	const { internalAdapter, sessionConfig } = ctx.context;
	const { session, user } = current;
	const account = await internalAdapter.findCredentialAccount(user.id);
	if (account?.password) {
		const row = await internalAdapter.findVerificationValue(
			confirmationOf(session.id)
		);
		if (!row || row.value !== user.id || row.expiresAt <= new Date()) {
			throw new APIError("FORBIDDEN", {
				code: PASSKEY_ERROR_CODES.confirmationRequired,
				message: "Enter your password first",
			});
		}
	} else if (
		Date.now() - new Date(session.createdAt).getTime() >=
		sessionConfig.freshAge * 1000
	) {
		throw new APIError("FORBIDDEN", {
			code: "SESSION_NOT_FRESH",
			message: "Session is not fresh",
		});
	}
	if (ctx.path === PASSKEY_PATHS.registerOptions) {
		const count = await ctx.context.adapter.count({
			model: "passkey",
			where: [{ field: "userId", value: user.id }],
		});
		if (count >= PASSKEY_LIMIT) {
			throw new APIError("BAD_REQUEST", {
				code: PASSKEY_ERROR_CODES.limitReached,
				message: `An account can have ${PASSKEY_LIMIT} passkeys`,
			});
		}
	}
	// Just checked, and more strictly: the plugin's own rule would refuse a
	// session older than a day even right after its password was entered.
	return { context: { context: { sessionConfig: { freshAge: 0 } } } };
});

/** The sign-in options, asking the device to check the person. */
const requireDeviceCheck = createAuthMiddleware((ctx) => {
	const { returned } = ctx.context;
	return Promise.resolve(
		returned instanceof Error || !returned
			? undefined
			: { ...returned, userVerification: "required" }
	);
});

function guardPlugin({ emails, onEvent }: PasskeyOptions) {
	const reportChange = createAuthMiddleware(async (ctx) => {
		const change = CHANGE_OF_PATH[ctx.path];
		const { returned, session: current } = ctx.context;
		if (!(change && current) || returned instanceof Error) {
			return;
		}
		const { session, user } = current;
		await onEvent(
			{ type: EVENT_OF_CHANGE[change], userId: user.id },
			ctx.headers
		);
		if (change === "renamed") {
			return;
		}
		// One password, one change.
		await ctx.context.internalAdapter.deleteVerificationByIdentifier(
			confirmationOf(session.id)
		);
		if (emails) {
			sendInBackground(`passkey ${change}`, () =>
				emails.passkeyChanged({
					change,
					changedAt: new Date(),
					user: { email: user.email, name: user.name },
				})
			);
		}
	});
	const on = (path: string) => (ctx: { path?: string }) => ctx.path === path;
	const within = (paths: ReadonlySet<string>) => (ctx: { path?: string }) =>
		paths.has(ctx.path ?? "");
	return {
		endpoints: { confirmPasskeyChange: confirmEndpoint },
		hooks: {
			after: [
				{
					handler: reportChange,
					matcher: (ctx) => Boolean(CHANGE_OF_PATH[ctx.path ?? ""]),
				},
				{
					handler: requireDeviceCheck,
					matcher: on(PASSKEY_PATHS.signInOptions),
				},
			],
			before: [
				cookieSessionOnly(CONFIRMED_PATHS),
				{ handler: checkName, matcher: within(NAMED_PATHS) },
				{ handler: checkCredentialId, matcher: on(PASSKEY_PATHS.signIn) },
				{ handler: requireConfirmation, matcher: within(CONFIRMED_PATHS) },
			],
		},
		id: "alchemy-passkeys",
		rateLimit: [
			{
				...PASSKEY_CONFIRM_LIMIT,
				pathMatcher: (path: string) => path === PASSKEY_CONFIRM_PATH,
			},
			{
				...PASSKEY_SIGN_IN_LIMIT,
				pathMatcher: (path: string) =>
					path === PASSKEY_PATHS.signInOptions || path === PASSKEY_PATHS.signIn,
			},
		],
	} satisfies BetterAuthPlugin;
}

export function passkeyPlugins(options: PasskeyOptions) {
	return [sitePasskeys(options.webOrigin), guardPlugin(options)] as const;
}
