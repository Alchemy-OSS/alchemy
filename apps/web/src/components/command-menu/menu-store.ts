"use client";

import { useSyncExternalStore } from "react";

/**
 * Open state of the command menu, shared by the keyboard shortcut, the
 * header button and the menu itself without a React provider.
 */

type Listener = () => void;

let open = false;
/** What had focus when the menu opened; focus goes back there on close. */
let returnFocus: HTMLElement | null = null;
const listeners = new Set<Listener>();

function emit() {
	for (const listener of listeners) {
		listener();
	}
}

function subscribe(listener: Listener) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function getOpen() {
	return open;
}

function getServerOpen() {
	return false;
}

export function useCommandMenuOpen(): boolean {
	return useSyncExternalStore(subscribe, getOpen, getServerOpen);
}

export function openCommandMenu() {
	if (open) {
		return;
	}
	const active =
		typeof document === "undefined" ? null : document.activeElement;
	returnFocus =
		active instanceof HTMLElement && active !== document.body ? active : null;
	open = true;
	emit();
}

export function closeCommandMenu() {
	if (!open) {
		return;
	}
	open = false;
	emit();
}

export function toggleCommandMenu() {
	if (open) {
		closeCommandMenu();
	} else {
		openCommandMenu();
	}
}

/** The element to focus after the menu (or a confirm dialog it opened) closes, if it is still on the page. */
export function focusReturnTarget(): HTMLElement | null {
	return returnFocus?.isConnected ? returnFocus : null;
}

// ---------------------------------------------------------------------------
// Panel navigation: inside the server panel, links go through its
// unsaved-changes guard. The panel registers its navigate function here
// (see panel-bridge.tsx); elsewhere the menu uses the router directly.
// ---------------------------------------------------------------------------

type Navigate = (href: string) => void;

let panelNavigate: Navigate | null = null;

export function setPanelNavigate(navigate: Navigate | null) {
	panelNavigate = navigate;
}

export function getPanelNavigate(): Navigate | null {
	return panelNavigate;
}
