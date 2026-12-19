import type { CapacityUnavailableDetails } from "@alchemy/shared/availability";
import type { Dispatch, SetStateAction } from "react";
import { toast } from "sonner";

import { capacityMessage, capacityUnavailable } from "@/lib/availability";
import { errorMessage } from "@/lib/errors";
import { eulaRequiredError } from "@/lib/eula";

import { type DeployDraft, EULA_REQUIRED_ERROR } from "./deploy-state";

/** Fallback when a refused create carries no readable message. */
export const CREATE_FAILED_TEXT = "Could not create the server";

/** Toast for a draft that failed validation. */
export function invalidDraftMessage(errors: Record<string, string>): string {
	const onlyEula = Object.keys(errors).length === 1 && "acceptEula" in errors;
	return onlyEula ? EULA_REQUIRED_ERROR : "Please fix the highlighted fields";
}

/**
 * The line under the Create button after a failed create, or null. Capacity
 * and EULA refusals have their own notice and field error; anything else
 * (network error, a non-JSON 403 from a proxy, 5xx, a plain refusal) is
 * written out here so a failed click never looks like nothing happened.
 */
export function createFailureText(error: unknown): string | null {
	if (!error || capacityUnavailable(error) || eulaRequiredError(error)) {
		return null;
	}
	return errorMessage(error, CREATE_FAILED_TEXT);
}

/**
 * v5 refusals of a create: capacity (waitlist) and a missing EULA
 * acceptance. Value taken since the page loaded (issue #99) switches the
 * draft to Performance with a short note, ready to deploy again.
 */
export function handleCreateError(
	error: unknown,
	actions: {
		invalidateAvailability: () => void;
		setCapacityError: (details: CapacityUnavailableDetails) => void;
		setDraft: Dispatch<SetStateAction<DeployDraft>>;
		setErrors: Dispatch<SetStateAction<Record<string, string>>>;
	}
): void {
	const capacity = capacityUnavailable(error);
	if (capacity?.reason === "value_sold_out") {
		actions.setDraft((d) => ({ ...d, capacityTier: "performance" }));
		actions.invalidateAvailability();
		toast.info(capacityMessage(capacity));
		return;
	}
	if (capacity) {
		actions.setCapacityError(capacity);
		actions.invalidateAvailability();
		toast.error(capacityMessage(capacity));
		return;
	}
	if (eulaRequiredError(error)) {
		actions.setDraft((d) => ({ ...d, acceptEula: false }));
		actions.setErrors((current) => ({
			...current,
			acceptEula: EULA_REQUIRED_ERROR,
		}));
	}
	toast.error(errorMessage(error, CREATE_FAILED_TEXT));
}
