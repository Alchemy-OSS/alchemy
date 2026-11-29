import { MOBILE_BAR_HEIGHT_VAR } from "./mobile-bar";

/**
 * Bottom offsets for the toaster. Pages with a fixed bottom bar (the deploy
 * wizard below lg, the upload queue below md) raise `--toast-offset-bottom`
 * in index.css so toasts sit above them at every width, not only below
 * sonner's 600px mobile breakpoint.
 *
 * On phones the bottom icon bar is under all of that. Its height
 * (`--mobile-bar-height`, unset from md up) is added on top, so a toast
 * clears the bar and whatever the page stacks above it.
 */
export const TOAST_OFFSET_VAR = "--toast-offset-bottom";

/** A page offset (or the default gap) plus the bar's height, 0 without a bar. */
function aboveMobileBar(gap: string): string {
	return `calc(var(${TOAST_OFFSET_VAR}, ${gap}) + var(${MOBILE_BAR_HEIGHT_VAR}, 0px))`;
}

export const TOAST_OFFSET = {
	bottom: aboveMobileBar("24px"),
} as const;

export const TOAST_MOBILE_OFFSET = {
	bottom: aboveMobileBar("16px"),
} as const;
