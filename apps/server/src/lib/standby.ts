/**
 * #67: during a release a standby copy of the API answers plain HTTP while
 * the main API restarts. It must not take live connections: an agent or a
 * browser console on the standby would be cut when it stops, and the
 * standby runs no agent hub. A 503 makes both retry, and their retry lands
 * on the main API once it is back.
 */
export function standbyFetch<S>(
	fetch: (request: Request, server: S) => Response | Promise<Response>
): (request: Request, server: S) => Response | Promise<Response> {
	return (request, server) => {
		if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
			return new Response("The API is restarting. Retry shortly.", {
				headers: { "retry-after": "5" },
				status: 503,
			});
		}
		return fetch(request, server);
	};
}
