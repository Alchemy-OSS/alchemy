/**
 * Keyboard shortcut of the command menu: Ctrl+K or Cmd+K opens it from
 * anywhere while signed in. Pure helpers so they can be tested without a DOM.
 */

export type Platform = "mac" | "other";

/** Value for `aria-keyshortcuts` on anything that opens the menu. */
export const COMMAND_MENU_KEYSHORTCUTS = "Control+K Meta+K";

const LATIN_LETTER = /^[a-z]$/i;
const APPLE_PLATFORM = /mac|iphone|ipad|ipod/i;

export interface ShortcutKeyEvent {
	altKey: boolean;
	code?: string;
	ctrlKey: boolean;
	defaultPrevented?: boolean;
	isComposing?: boolean;
	key: string;
	metaKey: boolean;
	shiftKey: boolean;
}

/**
 * Whether a keydown is Ctrl+K or Cmd+K. Shift and Alt variants are left to
 * the page. On keyboard layouts without Latin letters the physical K key
 * (`code` "KeyK") counts too.
 */
export function isCommandMenuShortcut(event: ShortcutKeyEvent): boolean {
	if (event.defaultPrevented || event.isComposing) {
		return false;
	}
	if (event.altKey || event.shiftKey) {
		return false;
	}
	// Exactly one of Ctrl and Cmd.
	if (event.ctrlKey === event.metaKey) {
		return false;
	}
	if (event.key.toLowerCase() === "k") {
		return true;
	}
	return !LATIN_LETTER.test(event.key) && event.code === "KeyK";
}

export interface NavigatorLike {
	platform?: string;
	userAgent?: string;
	userAgentData?: { platform?: string };
}

/** Apple keyboards show Cmd, every other platform Ctrl. */
export function detectPlatform(nav: NavigatorLike | undefined): Platform {
	if (!nav) {
		return "other";
	}
	const source =
		nav.userAgentData?.platform || nav.platform || nav.userAgent || "";
	return APPLE_PLATFORM.test(source) ? "mac" : "other";
}

/** Keys to show for the shortcut, one entry per key cap. */
export function shortcutKeys(platform: Platform): readonly string[] {
	return platform === "mac" ? ["⌘", "K"] : ["Ctrl", "K"];
}

/** The shortcut as words for screen readers and titles. */
export function shortcutText(platform: Platform): string {
	return platform === "mac" ? "Command K" : "Control K";
}

/** Whether a key event comes from inside the Monaco file editor, which owns its own Ctrl+K chords. */
export function isInsideCodeEditor(target: EventTarget | null): boolean {
	const element = target as { closest?: (selector: string) => unknown } | null;
	return Boolean(element?.closest?.(".monaco-editor"));
}
