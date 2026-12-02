/** The legacy keyCode browsers report for a key an input method consumed. */
const IME_PROCESS_KEY = 229;

interface KeyLike {
	isComposing?: boolean;
	keyCode?: number;
}

/**
 * Whether a key press belongs to an input method (Japanese, Chinese, Korean
 * and others) that is still composing text. Enter then confirms the
 * characters, so a field that acts on Enter must ignore it. Safari resets
 * `isComposing` before the confirming keydown, so keyCode 229 is checked too.
 * Accepts a DOM KeyboardEvent or a React one.
 */
export function isImeComposing(
	event: KeyLike | { nativeEvent: KeyLike }
): boolean {
	const native = "nativeEvent" in event ? event.nativeEvent : event;
	return native.isComposing === true || native.keyCode === IME_PROCESS_KEY;
}
