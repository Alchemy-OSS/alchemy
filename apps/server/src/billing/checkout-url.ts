/** A checkout's success URL with the server's id (Polar fills in {CHECKOUT_ID}). */
export function withServerId(url: string, serverId: string): string {
	try {
		const parsed = new URL(url);
		parsed.searchParams.set("serverId", serverId);
		// Polar substitutes {CHECKOUT_ID}; URLSearchParams would encode the braces.
		return parsed.toString().replaceAll("%7BCHECKOUT_ID%7D", "{CHECKOUT_ID}");
	} catch {
		return `${url}${url.includes("?") ? "&" : "?"}serverId=${encodeURIComponent(serverId)}`;
	}
}

/**
 * The success URL of an add-on's checkout: the page then says that the
 * add-on is paid and links to the server it is for.
 */
export function addonSuccessUrl(
	url: string,
	serverId: string,
	addonId: string
): string {
	return `${withServerId(url, serverId)}&addon=${encodeURIComponent(addonId)}`;
}
