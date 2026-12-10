import type { NodeErrorCode } from "@alchemy/shared/nodes";

import { errorMessage } from "../lib/logger";
import { ArmError } from "./arm-client";
import { hetznerErrorCode } from "./hetzner-nodes";
import { NodeNameError } from "./node-names";
import { OvhApiError } from "./ovh-api";
import { OvhCapacityError } from "./ovh-nodes";
import { providerRefusalOf } from "./provider-refusal";

/**
 * The machine-readable reason (`errorCode`) of a provider failure, next to
 * its text (`error`). A provider's refusal (./provider-refusal.ts) keeps
 * its own code; a name that could not be pointed at its node
 * (./node-names.ts) is `https_unavailable`; Azure's, Hetzner's and OVH's
 * codes are matched here, once; every other failure is `internal`.
 */

const QUOTA_TEXT = /quota/i;
/** OVH's words for "the region has no room for this flavor now". */
const OVH_CAPACITY_TEXT =
	/out of stock|(insufficient|not enough) (capacity|resources)/i;

/** Longest `error` kept on a node. */
export const ERROR_MAX_CHARS = 500;

/** Azure codes of "the subscription may not have more of this". */
const QUOTA_CODES = new Set([
	"QuotaExceeded",
	"OperationNotAllowed",
	"PublicIPCountLimitReached",
	"SubscriptionRequestsThrottled",
]);
/** Azure codes of "the region has no room for this size now". */
const CAPACITY_CODES = new Set([
	"AllocationFailed",
	"OverconstrainedAllocationRequest",
	"OverconstrainedZonalAllocationRequest",
	"SkuNotAvailable",
	"ZonalAllocationFailed",
]);

export interface NodeFailure {
	code: NodeErrorCode;
	message: string;
}

/** Hetzner codes of "the project may not have more of this". */
const HETZNER_QUOTA_CODES = new Set([
	"resource_limit_exceeded",
	"rate_limit_exceeded",
]);
/** Hetzner codes of "the location has no room for this type now". */
const HETZNER_CAPACITY_CODES = new Set([
	"resource_unavailable",
	"placement_error",
]);

/** Hetzner's code of a capacity or quota failure; null for any other error. */
function hetznerFailureCode(error: unknown): NodeErrorCode | null {
	const code = hetznerErrorCode(error);
	if (code === null) {
		return null;
	}
	if (HETZNER_CAPACITY_CODES.has(code)) {
		return "capacity_unavailable";
	}
	return HETZNER_QUOTA_CODES.has(code) ? "quota_exceeded" : null;
}

/** OVH's capacity or quota failure (its own check or the API's answer). */
function ovhFailureCode(error: unknown): NodeErrorCode | null {
	if (error instanceof OvhCapacityError) {
		return error.code;
	}
	if (!(error instanceof OvhApiError)) {
		return null;
	}
	if (error.status === 429 || QUOTA_TEXT.test(error.message)) {
		return "quota_exceeded";
	}
	return OVH_CAPACITY_TEXT.test(error.message) ? "capacity_unavailable" : null;
}

/** Azure's (ARM's) capacity or quota failure. */
function azureFailureCode(error: unknown): NodeErrorCode | null {
	if (!(error instanceof ArmError)) {
		return null;
	}
	if (CAPACITY_CODES.has(error.code)) {
		return "capacity_unavailable";
	}
	const quota =
		QUOTA_CODES.has(error.code) &&
		(error.code !== "OperationNotAllowed" || QUOTA_TEXT.test(error.message));
	return quota ? "quota_exceeded" : null;
}

/** The provider codes, one cloud each; the first that knows the error wins. */
const PROVIDER_FAILURE_CODES = [
	hetznerFailureCode,
	ovhFailureCode,
	azureFailureCode,
] as const;

/** The code of a failure Alchemy raised itself (a refusal, a name). */
function ownFailureCode(error: unknown): NodeErrorCode | null {
	const refusal = providerRefusalOf(error);
	if (refusal) {
		return refusal.code;
	}
	return error instanceof NodeNameError ? "https_unavailable" : null;
}

/** The code and bounded text of a provider failure. */
export function nodeFailureOf(error: unknown): NodeFailure {
	const message = errorMessage(error).slice(0, ERROR_MAX_CHARS);
	const own = ownFailureCode(error);
	if (own) {
		return { code: own, message };
	}
	for (const codeOf of PROVIDER_FAILURE_CODES) {
		const code = codeOf(error);
		if (code) {
			return { code, message };
		}
	}
	return { code: "internal", message };
}
