import { ApiHttpError } from "../lib/errors";

/** 502 of a request that needs an answer of Polar and got none. */
export const providerSilent = () =>
	new ApiHttpError(
		502,
		"billing_failed",
		"The payment provider did not answer. Please try again."
	);
