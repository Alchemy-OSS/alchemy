import type { NodeErrorCode } from "@alchemy/shared/nodes";

/**
 * A provider's "no" that is not a failure of the call: its cost guard has
 * stopped the place nodes live in (`guard_stopped`, also when the guard's
 * state cannot be read: closed by default), or the VM or its resource
 * group is no longer there (`resource_gone`: removed outside Alchemy, which
 * is what a cost guard does). Neither is ever retried, recreated or
 * restarted by the control plane itself: only a new request of a caller
 * asks the provider again, and meets the same check.
 */
export type ProviderRefusalCode = Extract<
	NodeErrorCode,
	"guard_stopped" | "resource_gone"
>;

export class ProviderRefusal extends Error {
	readonly code: ProviderRefusalCode;

	constructor(code: ProviderRefusalCode, message: string) {
		super(message);
		this.name = "ProviderRefusal";
		this.code = code;
	}
}

/** The refusal `error` is, or null. */
export const providerRefusalOf = (error: unknown): ProviderRefusal | null =>
	error instanceof ProviderRefusal ? error : null;
