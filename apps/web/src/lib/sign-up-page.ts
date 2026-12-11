import type { CatalogFeatures } from "@alchemy/shared/api";

/**
 * What `/signup` shows: the sign-up form, the waitlist while sign-ups are
 * paused (`features.signupsPaused`), or the form held (disabled) while
 * the catalog that says which is loading. A catalog that fails to
 * load shows the form: the API's 403 `signups_paused` is the backstop, and
 * the form shows it.
 */
export type SignUpPage = "checking" | "form" | "paused";

export function signUpPage(catalog: {
	data?: { features?: Pick<CatalogFeatures, "signupsPaused"> } | undefined;
	isPending: boolean;
}): SignUpPage {
	if (catalog.data) {
		return catalog.data.features?.signupsPaused === true ? "paused" : "form";
	}
	return catalog.isPending ? "checking" : "form";
}
