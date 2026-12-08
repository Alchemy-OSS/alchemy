import type { NodeErrorCode } from "@alchemy/shared/nodes";

import { errorMessage } from "../lib/logger";
import { ArmError } from "./arm-client";

/**
 * The machine-readable reason (`errorCode`) of a provider failure, next to
 * its text (`error`). Azure's codes are matched here, once; every other
 * failure is `internal`. A second provider adds its own codes here.
 */

const QUOTA_TEXT = /quota/i;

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

/** The code and bounded text of a provider failure. */
export function nodeFailureOf(error: unknown): NodeFailure {
	const message = errorMessage(error).slice(0, ERROR_MAX_CHARS);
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
