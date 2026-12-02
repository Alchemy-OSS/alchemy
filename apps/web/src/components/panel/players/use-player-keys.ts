"use client";

import { useEffect, useRef } from "react";

import { createPlayerKeys } from "@/lib/panel/players-pro-rows";
import { isTypingTarget } from "@/lib/panel/sections";

/**
 * Single-key shortcuts of the Players page, e.g. `{ f: focusSearch }`. Keys
 * are lower case. A handler returns false to let the key through.
 */
export function usePlayerKeys(handlers: Record<string, () => boolean>) {
	const latest = useRef(handlers);
	latest.current = handlers;
	useEffect(() => {
		const match = createPlayerKeys();
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented) {
				return;
			}
			// An open dialog or menu owns the keyboard (isTypingTarget covers them).
			const key = match(event, isTypingTarget(event.target as Element | null));
			const handler = key ? latest.current[key] : undefined;
			if (handler?.()) {
				event.preventDefault();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);
}
