"use client";

import { useEffect } from "react";

import { BUILD_ID } from "@/lib/build-version";
import { siteSansFontUrl } from "@/lib/offline/font";
import {
	REFRESH_MESSAGE,
	type RefreshMessage,
	SW_PATH,
} from "@/lib/offline/protocol";

const enabled = process.env.NODE_ENV === "production";

/**
 * Registers the offline worker (public/sw.js, #79): a page load with no
 * network shows the offline page instead of the browser's error. Production
 * only, so dev keeps plain network behaviour. Registers after the page has
 * loaded, then hands the worker the build id and the site's font file so
 * its copy of the offline page stays current.
 */
export function OfflineWorker() {
	useEffect(() => {
		if (!(enabled && "serviceWorker" in navigator)) {
			return;
		}
		let cancelled = false;
		const register = async () => {
			try {
				await navigator.serviceWorker.register(SW_PATH, {
					scope: "/",
					updateViaCache: "none",
				});
				const registration = await navigator.serviceWorker.ready;
				if (cancelled) {
					return;
				}
				const message: RefreshMessage = {
					build: BUILD_ID,
					font: siteSansFontUrl(),
					type: REFRESH_MESSAGE,
				};
				registration.active?.postMessage(message);
			} catch {
				// Workers blocked or unsupported (some private modes): the
				// browser's own offline error stays, nothing else changes.
			}
		};
		if (document.readyState === "complete") {
			register();
		} else {
			window.addEventListener("load", register, { once: true });
		}
		return () => {
			cancelled = true;
			window.removeEventListener("load", register);
		};
	}, []);
	return null;
}
