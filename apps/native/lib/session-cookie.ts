/**
 * The `Cookie` header for a native API request. Reading the session from
 * secure storage can fail (keychain locked or not available to the build):
 * the request then goes out signed out instead of not at all, so public
 * reads such as the catalog (sign-ups paused, prices) still load and a
 * signed-in route answers 401 as it would without a session.
 */
export async function cookieHeaders(
	readCookie: () => unknown
): Promise<Record<string, string>> {
	let cookie: unknown;
	try {
		cookie = await readCookie();
	} catch {
		return {};
	}
	return typeof cookie === "string" && cookie ? { Cookie: cookie } : {};
}
