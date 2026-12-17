/**
 * The Polar API version every request of this repo asks for. A request
 * without the header follows Polar's current version, so a new Polar
 * release could change billing without a deploy here. Webhook payloads are
 * versioned apart from this, by the `api_version` of the endpoint in Polar.
 *
 * https://polar.sh/docs/api-reference/2026-10/versioning
 */
export const POLAR_API_VERSION = "2026-10";

export const POLAR_VERSION_HEADER = "Polar-Version";
