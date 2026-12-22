import { type ApiRoute, route } from "./openapi-route";
import {
	ResetStaffInputSchema,
	ResetStaffResponseSchema,
	StaffListDtoSchema,
} from "./staff-sign-in";

/**
 * The admins and how they sign in (`apps/server/src/routes/admin-staff.ts`).
 * No `operatorKey`: an API key can call neither, whatever its scope.
 */
export const STAFF_ROUTES: readonly ApiRoute[] = [
	route({
		auth: "operator",
		method: "GET",
		path: "/api/admin/staff",
		response: StaffListDtoSchema,
		since: "v7",
		summary: "The admins and whether each has an authenticator or a passkey",
		tag: "Operator",
	}),
	route({
		auth: "operator",
		body: ResetStaffInputSchema,
		method: "POST",
		path: "/api/admin/staff/{userId}/reset-two-step",
		response: ResetStaffResponseSchema,
		since: "v7",
		summary:
			"Reset another admin's two-step sign-in after a lost device, with a reason for the audit log; it signs them out everywhere and asks to confirm every time",
		tag: "Operator",
	}),
];
