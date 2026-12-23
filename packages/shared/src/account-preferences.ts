import { z } from "zod";

import { TimeZoneSchema } from "./schedules";

/**
 * How an account likes things shown.
 *
 *   PATCH /api/account  AccountPreferencesInput -> AccountDto    (session only)
 *
 * `timeZone` is an IANA name picked by hand, or null for Auto: the zone of
 * the browser the account is opened in. It only changes how times are shown.
 * Every stored time, the API, exports and logs stay in UTC, and a schedule
 * keeps the zone it was given.
 */
export const AccountPreferencesInputSchema = z.object({
	timeZone: TimeZoneSchema.nullable(),
});
export type AccountPreferencesInput = z.infer<
	typeof AccountPreferencesInputSchema
>;
