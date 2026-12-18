/*
 * Offline fallback for the site (#79). One job: when a top-level page load
 * fails because the network is gone, show the branded offline page
 * (src/app/offline/route.ts) instead of the browser's own error.
 *
 * Nothing else is cached or served from a cache. API calls, Next's RSC and
 * data requests, scripts, images and form posts never reach respondWith, so
 * the browser fetches them as if there were no worker: no stale panel data.
 * Navigations go to the network first; the cache is only read when that
 * fetch fails. Only the offline page and its font live in the cache.
 *
 * Navigation preload stays off on purpose: with it on, a navigation this
 * worker leaves alone (an /api/ auth callback) would be requested twice.
 *
 * Change CACHE_VERSION whenever this file changes how the cache is laid
 * out: activate removes every older alchemy-offline-* cache. To retire the
 * worker, ship a version that calls self.registration.unregister().
 *
 * Keep the paths and the message type in sync with
 * src/lib/offline/protocol.ts (sw.test.ts checks them).
 */

const CACHE_VERSION = 1;
const CACHE_PREFIX = "alchemy-offline-";
const CACHE_NAME = `${CACHE_PREFIX}v${CACHE_VERSION}`;
const OFFLINE_PATH = "/offline";
const OFFLINE_FONT_PATH = "/offline/geist.woff2";
const OFFLINE_META_PATH = "/offline/meta.json";
const REFRESH_MESSAGE = "alchemy-offline:refresh";

/**
 * What the worker does with a request: "navigation" (network first, the
 * offline page if that fails), "offline-asset" (the offline page's font,
 * from the cache) or null (left alone: the browser fetches it).
 */
function requestKind(request, origin) {
	if (request.method !== "GET") {
		return null;
	}
	const url = new URL(request.url);
	if (url.origin !== origin) {
		return null;
	}
	if (url.pathname === OFFLINE_FONT_PATH) {
		return "offline-asset";
	}
	if (request.mode !== "navigate") {
		return null;
	}
	const path = url.pathname;
	if (
		path === "/api" ||
		path.startsWith("/api/") ||
		path.startsWith("/_next/")
	) {
		return null;
	}
	return "navigation";
}

/** A same-origin, content-hashed woff2 from next/font, or null. */
function trustedFontUrl(value, origin) {
	if (typeof value !== "string") {
		return null;
	}
	try {
		const url = new URL(value, origin);
		const ok =
			url.origin === origin &&
			url.pathname.startsWith("/_next/static/media/") &&
			url.pathname.endsWith(".woff2");
		return ok ? url.href : null;
	} catch {
		return null;
	}
}

async function cacheOfflinePage(cache) {
	await cache.add(new Request(OFFLINE_PATH, { cache: "reload" }));
}

async function readMeta(cache) {
	const meta = await cache.match(OFFLINE_META_PATH);
	if (!meta) {
		return {};
	}
	try {
		return await meta.json();
	} catch {
		return {};
	}
}

/**
 * Sent by every page load (src/components/offline-worker.tsx): refetches
 * the offline page after a deploy and keeps the site's font for it.
 */
async function refresh(data, origin) {
	const cache = await caches.open(CACHE_NAME);
	const previous = await readMeta(cache);
	const build = typeof data.build === "string" ? data.build : "";
	const font = trustedFontUrl(data.font, origin);
	const next = { build: previous.build, font: previous.font };
	if (!build || build !== previous.build) {
		try {
			await cacheOfflinePage(cache);
			next.build = build;
		} catch {
			// Offline or a failed deploy: keep the copy from install.
		}
	}
	if (font && font !== previous.font) {
		try {
			const response = await fetch(font);
			if (response.ok) {
				await cache.put(
					OFFLINE_FONT_PATH,
					new Response(await response.blob(), {
						headers: { "Content-Type": "font/woff2" },
					})
				);
				next.font = font;
			}
		} catch {
			// The page falls back to the system font.
		}
	}
	await cache.put(OFFLINE_META_PATH, Response.json(next));
}

async function navigate(request) {
	try {
		return await fetch(request);
	} catch (error) {
		const cache = await caches.open(CACHE_NAME);
		const offline = await cache.match(OFFLINE_PATH);
		if (offline) {
			return offline;
		}
		throw error;
	}
}

async function offlineAsset(request) {
	const cache = await caches.open(CACHE_NAME);
	return (await cache.match(request)) ?? fetch(request);
}

self.addEventListener("install", (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE_NAME);
			await cacheOfflinePage(cache);
			await self.skipWaiting();
		})()
	);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			const names = await caches.keys();
			await Promise.all(
				names
					.filter(
						(name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME
					)
					.map((name) => caches.delete(name))
			);
			await self.clients.claim();
		})()
	);
});

self.addEventListener("fetch", (event) => {
	const kind = requestKind(event.request, self.location.origin);
	if (kind === "navigation") {
		event.respondWith(navigate(event.request));
	} else if (kind === "offline-asset") {
		event.respondWith(offlineAsset(event.request));
	}
});

self.addEventListener("message", (event) => {
	const { data } = event;
	if (data && typeof data === "object" && data.type === REFRESH_MESSAGE) {
		event.waitUntil(refresh(data, self.location.origin));
	}
});
