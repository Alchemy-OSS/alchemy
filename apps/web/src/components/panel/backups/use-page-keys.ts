"use client";

import { useEffect, useRef } from "react";

import { createPageKeys } from "@/lib/panel/backups-pro";
import { isTypingTarget } from "@/lib/panel/sections";

/**
 * Single-key shortcuts of one panel page, e.g. `{ n: newBackup }`. Keys are
 * lower case. Presses in a field, with a modifier, or as the second key of
 * "G then a letter" are left alone. A handler returns false to let the key
 * through (nothing to do right now).
 */
export function usePageKeys(
	handlers: Record<string, () => boolean | undefined>
) {
	const latest = useRef(handlers);
	latest.current = handlers;
	useEffect(() => {
		const match = createPageKeys();
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented) {
				return;
			}
			const target = event.target as Element | null;
			// An open dialog or menu owns the keyboard.
			const typing =
				isTypingTarget(target) ||
				Boolean(
					target?.closest?.(
						'[role="dialog"], [role="alertdialog"], [role="menu"]'
					)
				);
			const key = match(event, typing);
			const handler = key ? latest.current[key] : undefined;
			if (handler && handler() !== false) {
				event.preventDefault();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);
}
