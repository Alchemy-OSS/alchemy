import { LEGAL_VERSION, SignUpConsentSchema } from "@alchemy/shared/legal";
import { APIError, createAuthMiddleware } from "better-auth/api";

/** Better Auth sign-up path that needs legal consent (v5 B6). */
export const SIGN_UP_EMAIL_PATH = "/sign-up/email";

/** Error code of a sign-up without (current) consent (v5 B6). */
export const CONSENT_REQUIRED_CODE = "consent_required";

/**
 * v5 B6: `user` fields stored by Better Auth. Neither is client input
 * (`/update-user` refuses both with FIELD_NOT_ALLOWED): an email sign-up
 * that passed the consent hook gets the current `LEGAL_VERSION` and a
 * server timestamp; afterwards only `POST /api/account/consent` writes them.
 */
export const USER_CONSENT_FIELDS = {
	termsAcceptedAt: { input: false, required: false, type: "date" },
	termsVersion: { input: false, required: false, type: "string" },
} as const;

/**
 * v5 B6: why a sign-up body lacks valid consent, or null when it may
 * proceed (`acceptTerms: true` with the current `LEGAL_VERSION`).
 */
export function signUpConsentProblem(body: unknown): string | null {
	const parsed = SignUpConsentSchema.safeParse(body);
	if (!parsed.success) {
		return "Accept the Terms of Service, Privacy Policy and Acceptable Use Policy to create an account";
	}
	if (parsed.data.termsVersion !== LEGAL_VERSION) {
		return "The terms changed; reload the page and accept the current version";
	}
	return null;
}

/** v5 B6: the sign-up hook (refuses email sign-ups without consent). */
export function consentHook(required: boolean) {
	return createAuthMiddleware((ctx) => {
		type Result = { context: typeof ctx } | undefined;
		if (ctx.path !== SIGN_UP_EMAIL_PATH) {
			return Promise.resolve<Result>(undefined);
		}
		const problem = required ? signUpConsentProblem(ctx.body) : null;
		if (problem) {
			return Promise.reject(
				new APIError("BAD_REQUEST", {
					code: CONSENT_REQUIRED_CODE,
					message: problem,
					version: LEGAL_VERSION,
				})
			);
		}
		// Neither is user input (`termsVersion` is server-set, see
		// `consentRecord`). Better Auth merges a hook's context over the
		// original with defu, so an omitted key would come back: blank them
		// instead (an empty `termsVersion` is ignored, not FIELD_NOT_ALLOWED).
		const body = {
			...(ctx.body as Record<string, unknown> | undefined),
			acceptTerms: false,
			termsVersion: "",
		};
		return Promise.resolve<Result>({ context: { ...ctx, body } });
	});
}

/**
 * v5 B6: the consent fields a new user is created with. Only an email
 * sign-up that the consent hook let through (which required the current
 * version) records consent; OAuth sign-ups, or any sign-up with the hook
 * off, store none and must use `POST /api/account/consent`.
 */
export function consentRecord(
	path: string | undefined,
	requireTermsConsent: boolean,
	now: Date = new Date()
): { termsAcceptedAt: Date | null; termsVersion: string | null } {
	const consented = requireTermsConsent && path === SIGN_UP_EMAIL_PATH;
	return consented
		? { termsAcceptedAt: now, termsVersion: LEGAL_VERSION }
		: { termsAcceptedAt: null, termsVersion: null };
}
