/**
 * The theme picked on the site, for a page that renders without the theme
 * provider (`app/global-error.tsx`). Same key and values as next-themes:
 * "light", "dark" or "system" (also when nothing is stored).
 */
export const THEME_STORAGE_KEY = "theme";

export function themeIsDark(
	stored: string | null,
	deviceIsDark: boolean
): boolean {
	if (stored === "dark" || stored === "light") {
		return stored === "dark";
	}
	return deviceIsDark;
}

/** Whether the page should be dark, read from this browser. */
export function readThemeIsDark(): boolean {
	let stored: string | null = null;
	try {
		stored = window.localStorage.getItem(THEME_STORAGE_KEY);
	} catch {
		// Storage is blocked: follow the device.
	}
	return themeIsDark(
		stored,
		window.matchMedia("(prefers-color-scheme: dark)").matches
	);
}
