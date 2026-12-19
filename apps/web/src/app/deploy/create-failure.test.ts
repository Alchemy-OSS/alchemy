import { describe, expect, test } from "bun:test";
import {
	HTTP_ERROR_CODE,
	NETWORK_ERROR_CODE,
	NETWORK_ERROR_TEXT,
	UNREADABLE_ERROR_TEXT,
} from "@alchemy/shared/client-errors";

import { ApiRequestError } from "@/lib/api-request";

import {
	CREATE_FAILED_TEXT,
	createFailureText,
	handleCreateError,
} from "./create-failure";
import type { DeployDraft } from "./deploy-state";

/*
 * A failed create is written under the Create button, so a click that went
 * nowhere (offline, an edge 403 without JSON) never looks like nothing
 * happened. Capacity and EULA refusals have their own notice instead.
 */
describe("createFailureText", () => {
	test("no failure: nothing under the button", () => {
		expect(createFailureText(null)).toBeNull();
		expect(createFailureText(undefined)).toBeNull();
	});

	test("a network error (fetch threw) says so", () => {
		const error = new ApiRequestError(
			0,
			NETWORK_ERROR_CODE,
			NETWORK_ERROR_TEXT
		);
		expect(createFailureText(error)).toBe(NETWORK_ERROR_TEXT);
	});

	test("a non-JSON 403 from a proxy says so", () => {
		const error = new ApiRequestError(
			403,
			HTTP_ERROR_CODE,
			UNREADABLE_ERROR_TEXT
		);
		expect(createFailureText(error)).toBe(UNREADABLE_ERROR_TEXT);
	});

	test("a refusal without a message gets the fallback", () => {
		expect(createFailureText(new ApiRequestError(500, "internal", ""))).toBe(
			CREATE_FAILED_TEXT
		);
		expect(createFailureText({})).toBe(CREATE_FAILED_TEXT);
	});

	test("capacity and EULA refusals leave the line to their own notice", () => {
		const capacity = new ApiRequestError(
			409,
			"capacity_unavailable",
			"Sold out",
			{
				alternatives: [],
				location: "fsn1",
				planId: "spark",
				reason: "sold_out",
			}
		);
		const eula = new ApiRequestError(400, "eula_required", "Accept the EULA");
		expect(createFailureText(capacity)).toBeNull();
		expect(createFailureText(eula)).toBeNull();
	});
});

describe("handleCreateError", () => {
	test("#99: Value just taken switches the draft to Performance", () => {
		const error = new ApiRequestError(
			409,
			"capacity_unavailable",
			"Value is not in stock",
			{ location: "westeurope", planId: "spark", reason: "value_sold_out" }
		);
		let draft: DeployDraft = {
			capacityTier: "value",
			gameId: "tf2",
			location: "westeurope",
			name: "Pubs",
			planId: "spark",
			variables: {},
		};
		let errors: Record<string, string> = {};
		let refreshed = 0;
		let notice: unknown = null;
		handleCreateError(error, {
			invalidateAvailability: () => {
				refreshed += 1;
			},
			setCapacityError: (details) => {
				notice = details;
			},
			setDraft: (next) => {
				draft = typeof next === "function" ? next(draft) : next;
			},
			setErrors: (next) => {
				errors = typeof next === "function" ? next(errors) : next;
			},
		});
		expect(draft.capacityTier).toBe("performance");
		expect(refreshed).toBe(1);
		// No "not available" notice: Performance is ready to deploy.
		expect(notice).toBeNull();
		expect(errors).toEqual({});
		expect(createFailureText(error)).toBeNull();
	});
});
