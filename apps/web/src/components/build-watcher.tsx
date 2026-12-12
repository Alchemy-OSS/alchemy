"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import {
	BUILD_ID,
	isNewerBuild,
	parseDeployedVersion,
	reloadOnceForChunkError,
	VERSION_PATH,
	VERSION_POLL_MS,
} from "@/lib/build-version";

const enabled = process.env.NODE_ENV === "production";

/**
 * Keeps an open tab on the live build without interrupting anyone:
 * - asks /version.json every few minutes while visible, and when the tab
 *   comes back into view;
 * - after a deploy, the next page change loads fresh from the new build
 *   (nothing reloads while someone is mid-form on the same page);
 * - a missing chunk from an old build reloads the page once, guarded so a
 *   broken deploy cannot loop.
 */
export function BuildWatcher() {
	const pathname = usePathname();
	// Set by the version check below once a newer build is live.
	const stale = useRef<boolean>(false);
	const lastPath = useRef(pathname);

	useEffect(() => {
		if (pathname === lastPath.current) {
			return;
		}
		lastPath.current = pathname;
		if (stale.current) {
			window.location.reload();
		}
	}, [pathname]);

	useEffect(() => {
		if (!(enabled && BUILD_ID)) {
			return;
		}
		let stopped = false;
		const check = async () => {
			if (stopped || stale.current || document.visibilityState !== "visible") {
				return;
			}
			try {
				const response = await fetch(VERSION_PATH, {
					cache: "no-store",
					headers: { accept: "application/json" },
				});
				if (!response.ok) {
					return;
				}
				const deployed = parseDeployedVersion(await response.json());
				if (isNewerBuild(BUILD_ID, deployed)) {
					stale.current = true;
				}
			} catch {
				// Offline or mid-deploy: the next check tries again.
			}
		};
		const onVisible = () => {
			check().catch(() => undefined);
		};
		const timer = window.setInterval(onVisible, VERSION_POLL_MS);
		document.addEventListener("visibilitychange", onVisible);
		window.addEventListener("focus", onVisible);
		return () => {
			stopped = true;
			window.clearInterval(timer);
			document.removeEventListener("visibilitychange", onVisible);
			window.removeEventListener("focus", onVisible);
		};
	}, []);

	useEffect(() => {
		if (!enabled) {
			return;
		}
		const onError = (event: ErrorEvent) => {
			reloadOnceForChunkError(event.error ?? event.message);
		};
		const onRejection = (event: PromiseRejectionEvent) => {
			reloadOnceForChunkError(event.reason);
		};
		window.addEventListener("error", onError);
		window.addEventListener("unhandledrejection", onRejection);
		return () => {
			window.removeEventListener("error", onError);
			window.removeEventListener("unhandledrejection", onRejection);
		};
	}, []);

	return null;
}
