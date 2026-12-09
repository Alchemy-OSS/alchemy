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
 */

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
	landingURL: string
) {
	return {
		autoSignInAfterVerification: true,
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
	webOrigin: string
) {
	return send
		? {
				emailVerification: emailVerificationOptions(
					send,
					`${webOrigin}${WEB_LANDING_PATH}`
				),
			}
		: {};
}

/** `createAuth`'s `onExistingUserSignUp`, only when a sender is configured. */
export function repeatSignUpConfig(
	send: ((email: VerificationEmail) => Promise<void>) | undefined,
	resend: ResendVerification
) {
	return send ? { onExistingUserSignUp: resendOnRepeatSignUp(resend) } : {};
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

/**
 * `emailAndPassword.onExistingUserSignUp`: a repeat sign-up of an unverified
 * address gets a new link. Verified addresses get nothing (the person can
 * sign in or reset the password). The mail is not awaited, so the answer
 * takes as long whether or not the address has an unverified account.
 */
export function resendOnRepeatSignUp(
	resend: ResendVerification,
	now: () => number = Date.now
) {
	const lastSent = new Map<string, number>();
	return async (
		{ user }: { user: { email: string; emailVerified: boolean } },
		request?: Request
	): Promise<void> => {
		if (user.emailVerified) {
			return;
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
