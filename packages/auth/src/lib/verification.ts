/**
 * Email verification mail (`requireEmailVerification`). A fresh link goes out:
 *
 * - on sign-up (`sendOnSignUp`);
 * - on every password sign-in of an unverified account (`sendOnSignIn`), so
 *   "Email not verified" always comes with a new link;
 * - on a repeat sign-up of an unverified address. Better Auth answers a
 *   repeat sign-up exactly like a new one (no account enumeration) but sends
 *   nothing, so someone who lost the first mail would wait forever.
 *
 * The web "Resend email" button uses Better Auth's public
 * `/send-verification-email`: the same answer for every address, at least
 * 500 ms, and 3 calls a minute per IP.
 *
 * Better Auth keeps the first password when a sign-up repeats for an
 * address that is not verified yet. Such an account is marked
 * (`repeatSignUpAt`), and its verification resets credentials set before
 * the address was proven: the password, sessions, passkeys and two-factor
 * go, and the link lands on the web "set a password" page instead of
 * signing in (`resetUnprovenCredentials`).
 */

import { randomBytes } from "node:crypto";
import { APIError } from "better-auth/api";

/** Verification mail to deliver (the link verifies the address and signs in). */
export interface VerificationEmail {
	url: string;
	user: { email: string; name: string };
}

/** A repeat sign-up resends at most once a minute per address (mail bombing). */
export const REPEAT_SIGN_UP_RESEND_MS = 60_000;

/**
 * `emailVerification` for Better Auth. A link without a destination (Better
 * Auth puts `/`, the API's own root) lands on `landingURL` instead: the web
 * sign-in form sends none, because a `callbackURL` on a successful sign-in
 * makes the Better Auth client reload the page.
 *
 * The mail is not awaited. Better Auth calls this only for an unverified
 * account, so waiting for a slow or failing send (with its retries) would
 * make those addresses answer slower, or with an error, than unknown or
 * verified ones. A failed send is logged without the address.
 */
export function emailVerificationOptions(
	send: (email: VerificationEmail) => Promise<void>,
	landingURL: string,
	beforeVerification?: BeforeVerification
) {
	return {
		autoSignInAfterVerification: true,
		...(beforeVerification
			? { beforeEmailVerification: beforeVerification }
			: {}),
		sendOnSignIn: true,
		sendOnSignUp: true,
		sendVerificationEmail: ({
			url,
			user,
		}: {
			url: string;
			user: { email: string; name: string };
		}): Promise<void> => {
			send({
				url: withLanding(url, landingURL),
				user: { email: user.email, name: user.name },
			}).catch((error: unknown) => {
				console.error(
					"[auth] verification mail failed:",
					error instanceof Error ? error.message : String(error)
				);
			});
			return Promise.resolve();
		},
	};
}

/** Where a link without a destination lands on the web app (signed in). */
export const WEB_LANDING_PATH = "/dashboard";

/** `createAuth`'s `emailVerification`, only when a sender is configured. */
export function emailVerificationConfig(
	send: ((email: VerificationEmail) => Promise<void>) | undefined,
	webOrigin: string,
	beforeVerification?: BeforeVerification
) {
	return send
		? {
				emailVerification: emailVerificationOptions(
					send,
					`${webOrigin}${WEB_LANDING_PATH}`,
					beforeVerification
				),
			}
		: {};
}

/** `createAuth`'s `onExistingUserSignUp`, only when a sender is configured. */
export function repeatSignUpConfig(
	send: ((email: VerificationEmail) => Promise<void>) | undefined,
	resend: ResendVerification,
	markRepeat?: MarkRepeatSignUp
) {
	return send
		? {
				onExistingUserSignUp: resendOnRepeatSignUp(
					resend,
					Date.now,
					markRepeat
				),
			}
		: {};
}

/** `url` with `callbackURL=landingURL` when its callback is missing or `/`. */
export function withLanding(url: string, landingURL: string): string {
	const link = new URL(url);
	const callback = link.searchParams.get("callbackURL");
	if (callback && callback !== "/") {
		return url;
	}
	link.searchParams.set("callbackURL", landingURL);
	return link.toString();
}

/** Sends a verification link to `email`, landing on `callbackURL` once verified. */
export type ResendVerification = (
	email: string,
	callbackURL: string | undefined
) => Promise<unknown>;

/** Marks an unverified account whose sign-up repeated (`repeatSignUpAt`). */
export type MarkRepeatSignUp = (userId: string) => Promise<void>;

/**
 * `emailAndPassword.onExistingUserSignUp`: a repeat sign-up of an unverified
 * address marks the account (its verification then resets the password)
 * and gets a new link. Verified addresses get nothing (the person can sign
 * in or reset the password). The mail is not awaited, so the answer takes
 * as long whether or not the address has an unverified account.
 */
export function resendOnRepeatSignUp(
	resend: ResendVerification,
	now: () => number = Date.now,
	markRepeat?: MarkRepeatSignUp
) {
	const lastSent = new Map<string, number>();
	return async (
		{ user }: { user: { email: string; emailVerified: boolean; id?: string } },
		request?: Request
	): Promise<void> => {
		if (user.emailVerified) {
			return;
		}
		// Before the resend limit: every repeat counts, mailed or not.
		if (markRepeat && user.id) {
			await markRepeat(user.id);
		}
		const at = now();
		for (const [address, sentAt] of lastSent) {
			if (at - sentAt >= REPEAT_SIGN_UP_RESEND_MS) {
				lastSent.delete(address);
			}
		}
		const key = user.email.toLowerCase();
		if (lastSent.has(key)) {
			return;
		}
		lastSent.set(key, at);
		const callbackURL = await signUpCallbackURL(request);
		resend(user.email, callbackURL).catch((error: unknown) => {
			console.error(
				"[auth] verification mail on repeat sign-up failed:",
				error instanceof Error ? error.message : String(error)
			);
		});
	};
}

/**
 * The sign-up's `callbackURL`. Better Auth's origin check has already
 * refused the request when it is not a trusted origin.
 */
async function signUpCallbackURL(
	request: Request | undefined
): Promise<string | undefined> {
	try {
		const body = (await request?.json()) as { callbackURL?: unknown } | null;
		return typeof body?.callbackURL === "string" ? body.callbackURL : undefined;
	} catch {
		return undefined;
	}
}

/**
 * User field set when a sign-up repeats for the address before it is
 * verified. Server-set only, never sent to clients.
 */
export const REPEAT_SIGN_UP_FIELDS = {
	repeatSignUpAt: {
		input: false,
		required: false,
		returned: false,
		type: "date",
	},
} as const;

/** Better Auth's `emailVerification.beforeEmailVerification`. */
export type BeforeVerification = (
	user: { id: string },
	request?: Request
) => Promise<void>;

/** Better Auth's identifier prefix of password reset tokens. */
const RESET_IDENTIFIER_PREFIX = "reset-password:";
const RESET_TOKEN_BYTES = 24;

interface UserFilter {
	field: string;
	value: string;
}

/** The parts of Better Auth's context `resetUnprovenCredentials` uses. */
export interface CredentialResetContext {
	adapter: {
		deleteMany: (data: {
			model: string;
			where: UserFilter[];
		}) => Promise<unknown>;
		update: (data: {
			model: string;
			update: Record<string, unknown>;
			where: UserFilter[];
		}) => Promise<unknown>;
	};
	internalAdapter: {
		createVerificationValue: (data: {
			expiresAt: Date;
			identifier: string;
			value: string;
		}) => Promise<unknown>;
		deleteAccount: (id: string) => Promise<void>;
		deleteUserSessions: (userId: string) => Promise<void>;
		findAccounts: (
			userId: string
		) => Promise<{ id: string; providerId: string }[]>;
		findUserById: (userId: string) => Promise<{
			emailVerified: boolean;
			repeatSignUpAt?: unknown;
		} | null>;
		updateUser: (
			userId: string,
			data: Record<string, unknown>
		) => Promise<unknown>;
	};
}

/** Marks `userId` as signed up again before verification (no hooks run). */
export async function markRepeatSignUp(
	context: Pick<CredentialResetContext, "adapter">,
	userId: string,
	at: Date = new Date()
): Promise<void> {
	await context.adapter.update({
		model: "user",
		update: { repeatSignUpAt: at },
		where: [{ field: "id", value: userId }],
	});
}

export interface CredentialResetOptions {
	context: () => Promise<CredentialResetContext>;
	/**
	 * Runs after the reset, before the redirect: revoke what else the
	 * account holds (old reset links, API keys) and audit it.
	 */
	onReset: (userId: string, request?: Request) => Promise<void>;
	/** The web page that sets a password with `?token=`. */
	setPasswordURL: string;
	/** Lifetime of the set-password token. */
	tokenTtlSeconds: number;
}

/**
 * `beforeEmailVerification`: verification of an account whose sign-up
 * repeated resets credentials set before the address was proven. The
 * password, sessions, passkeys and two-factor are removed, the address is
 * verified, and the link answers with a redirect to the set-password page
 * carrying a fresh one-time token (the person opening it holds the
 * mailbox). Nobody is signed in. Other accounts verify as before.
 */
export function resetUnprovenCredentials(
	options: CredentialResetOptions
): BeforeVerification {
	return async (user, request) => {
		const context = await options.context();
		const { adapter, internalAdapter } = context;
		const stored = await internalAdapter.findUserById(user.id);
		if (!stored || stored.emailVerified || !stored.repeatSignUpAt) {
			return;
		}
		const accounts = await internalAdapter.findAccounts(user.id);
		await Promise.all(
			accounts
				.filter((account) => account.providerId === "credential")
				.map((account) => internalAdapter.deleteAccount(account.id))
		);
		await internalAdapter.deleteUserSessions(user.id);
		const owned = [{ field: "userId", value: user.id }];
		await adapter.deleteMany({ model: "passkey", where: owned });
		await adapter.deleteMany({ model: "twoFactor", where: owned });
		await internalAdapter.updateUser(user.id, {
			emailVerified: true,
			repeatSignUpAt: null,
			twoFactorEnabled: false,
		});
		await options.onReset(user.id, request);
		const token = randomBytes(RESET_TOKEN_BYTES).toString("base64url");
		await internalAdapter.createVerificationValue({
			expiresAt: new Date(Date.now() + options.tokenTtlSeconds * 1000),
			identifier: `${RESET_IDENTIFIER_PREFIX}${token}`,
			value: user.id,
		});
		const target = new URL(options.setPasswordURL);
		target.searchParams.set("token", token);
		throw new APIError("FOUND", undefined, { location: target.toString() });
	};
}
