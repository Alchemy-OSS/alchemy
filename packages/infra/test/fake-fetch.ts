import type { FetchLike } from "../src/hetzner-api";

/**
 * A Hetzner API stand-in: each path answers its JSON, or one page after
 * another when given a list; other paths answer 404. Requested URLs are
 * pushed to `seen`.
 */
export const fakeFetch = (
	routes: Record<string, unknown[] | unknown>,
	seen: string[] = []
): FetchLike => {
	const pages = new Map<string, number>();
	return (input) => {
		seen.push(input);
		const url = new URL(input);
		const route = routes[url.pathname];
		if (route === undefined) {
			return Promise.resolve(new Response("not found", { status: 404 }));
		}
		if (Array.isArray(route)) {
			const index = pages.get(url.pathname) ?? 0;
			pages.set(url.pathname, index + 1);
			return Promise.resolve(Response.json(route[index]));
		}
		return Promise.resolve(Response.json(route));
	};
};
