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

/** The code and bounded text of a provider failure. */
export function nodeFailureOf(error: unknown): NodeFailure {
	const message = errorMessage(error).slice(0, ERROR_MAX_CHARS);
	const refusal = providerRefusalOf(error);
	if (refusal) {
		return { code: refusal.code, message };
	}
	if (error instanceof NodeNameError) {
		return { code: "https_unavailable", message };
	}
	const hetznerCode = hetznerErrorCode(error);
	if (hetznerCode !== null) {
		if (HETZNER_CAPACITY_CODES.has(hetznerCode)) {
			return { code: "capacity_unavailable", message };
		}
		if (HETZNER_QUOTA_CODES.has(hetznerCode)) {
			return { code: "quota_exceeded", message };
		}
	}
	if (error instanceof OvhCapacityError) {
		return { code: error.code, message };
	}
	if (error instanceof OvhApiError) {
		if (error.status === 429 || QUOTA_TEXT.test(error.message)) {
			return { code: "quota_exceeded", message };
		}
		if (OVH_CAPACITY_TEXT.test(error.message)) {
			return { code: "capacity_unavailable", message };
		}
	}
	if (error instanceof ArmError) {
		if (CAPACITY_CODES.has(error.code)) {
			return { code: "capacity_unavailable", message };
		}
		if (
			QUOTA_CODES.has(error.code) &&
			(error.code !== "OperationNotAllowed" || QUOTA_TEXT.test(error.message))
		) {
			return { code: "quota_exceeded", message };
		}
	}
	return { code: "internal", message };
}
