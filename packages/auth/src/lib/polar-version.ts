/**
 * The Polar API version every request of this repo asks for. A request
 * without the header follows Polar's current version, so a new Polar
 * release could change billing without a deploy here. Webhook payloads are
 * versioned apart from this, by the `api_version` of the endpoint in Polar.
 *
 * https://polar.sh/docs/api-reference/2026-10/versioning
 */
export const POLAR_API_VERSION = "2026-10";

/**
 * The version of the credits calls the SDK has no method for
 * (`./polar-http.ts`): 2027-01 is the first with manual meter credits
 * (`POST /v1/customer-meters/credits`) and orders by external customer id.
 */
export const POLAR_CREDITS_API_VERSION = "2027-01";

export const POLAR_VERSION_HEADER = "Polar-Version";
