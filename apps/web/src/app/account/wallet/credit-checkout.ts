import type {
	CreditCheckoutInput,
	CreditCheckoutResponse,
} from "@alchemy/shared/credits-top-up";
import type { UseMutationOptions } from "@tanstack/react-query";

import { walletApi } from "./wallet-api";

interface CreditCheckoutDeps {
	checkout: (input: CreditCheckoutInput) => Promise<CreditCheckoutResponse>;
	navigate: (url: string) => void;
}

const browserDeps: CreditCheckoutDeps = {
	checkout: walletApi.checkout,
	navigate: (url) => window.location.assign(url),
};

/** Opens the checkout of a credit pack and sends the browser there. */
export function creditCheckoutOptions(
	deps: CreditCheckoutDeps = browserDeps
): UseMutationOptions<CreditCheckoutResponse, Error, CreditCheckoutInput> {
	return {
		mutationFn: (input) => deps.checkout(input),
		onSuccess: ({ checkoutUrl }) => deps.navigate(checkoutUrl),
	};
}

/**
 * Whether "Continue to checkout" is locked. It stays so after the answer: the
 * browser is leaving. Coming Back resets the checkout, which frees it (#238).
 */
export function creditCheckoutBusy(checkout: {
	isPending: boolean;
	isSuccess: boolean;
}): boolean {
	return checkout.isPending || checkout.isSuccess;
}
