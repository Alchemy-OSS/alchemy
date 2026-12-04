/** Hetzner API fake: `server_types` with the given stock. */
export function hetznerFetch(
	stock: Record<string, Record<string, boolean>>
): typeof fetch {
	return ((input: string | URL) => {
		const url = new URL(String(input));
		const body = url.pathname.endsWith("/server_types")
			? {
					meta: { pagination: { next_page: null } },
					server_types: Object.entries(stock).map(([name, locations]) => ({
						locations: Object.entries(locations).map(
							([location, available]) => ({ available, name: location })
						),
						name,
					})),
				}
			: { meta: { pagination: { next_page: null, total_entries: 0 } } };
		return Promise.resolve(
			new Response(JSON.stringify(body), {
				headers: { "RateLimit-Remaining": "3000" },
			})
		);
	}) as typeof fetch;
}
