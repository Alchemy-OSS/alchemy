import type { CSSProperties } from "react";

/**
 * The one theme of every email, from the site's tokens
 * (packages/ui/src/styles/tokens.css): light is a #f5f5f5 canvas with a
 * white card, near-black ink and hairline #ebebeb borders; dark is the
 * site's Vercel-style black (#000 canvas, #0a0a0a card, #1f1f1f hairlines,
 * #ededed ink, #a1a1a1 muted, white as the only accent). The 14px control
 * radius and the 20px card radius are the site's `rounded-md` and
 * `rounded-lg`. Geist and Geist Mono are the site's fonts; mail clients
 * without them fall back to the system sans and mono.
 *
 * Inline styles are the base (clients that drop `<style>` still get the
 * light design). Dark mode is a set of class overrides in `DARK_CSS`, so
 * every element that changes colour also carries one of the `CLASS` names.
 */
export const colors = {
	background: "#f5f5f5",
	body: "#262626",
	border: "#ebebeb",
	card: "#ffffff",
	foreground: "#0a0a0a",
	muted: "#636363",
	onPrimary: "#fafafa",
	primary: "#0a0a0a",
	surface: "#f5f5f5",
} as const;

export const darkColors = {
	background: "#000000",
	body: "#d4d4d4",
	border: "#1f1f1f",
	card: "#0a0a0a",
	foreground: "#ededed",
	muted: "#a1a1a1",
	onPrimary: "#000000",
	primary: "#ededed",
	surface: "#171717",
} as const;

/** The site's success, warning and destructive inks, for the status dot. */
export const tones = {
	bad: "#dc2626",
	good: "#16a34a",
	neutral: "#a3a3a3",
	warn: "#d97706",
} as const;
export type Tone = keyof typeof tones;

export const fonts = {
	mono: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
	sans: 'Geist, "Geist Fallback", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
} as const;

/** Geist and Geist Mono for the clients that load web fonts (Apple Mail, iOS). */
export const FONT_STYLESHEET_URL =
	"https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@500;600&display=swap";

const radius = { card: "20px", chip: "10px", control: "14px" } as const;

/** Class names the dark-mode stylesheet targets. */
export const CLASS = {
	body: "em-body",
	button: "em-button",
	canvas: "em-canvas",
	card: "em-card",
	chip: "em-chip",
	code: "em-code",
	foreground: "em-fg",
	hr: "em-hr",
	/** A row of `ItemList`; the plain text prints it as "- item". */
	item: "em-item",
	link: "em-link",
	logoDark: "em-logo-dark",
	logoLight: "em-logo-light",
	muted: "em-muted",
	/** Links whose address the plain text leaves out (shown elsewhere). */
	plain: "em-plain",
	shell: "em-shell",
	surface: "em-surface",
} as const;

/**
 * Dark mode and the phone layout. Apple Mail, iOS Mail, Outlook for Mac
 * and Thunderbird read `prefers-color-scheme`; Outlook.com marks the
 * elements it recolours with `data-ogsc` (text) and `data-ogsb`
 * (backgrounds). Gmail's apps ignore all of it and invert colours
 * themselves: the logo sits on a chip whose white is a background image,
 * which Gmail leaves alone, so the black logo still reads there.
 */
export const DARK_CSS = `
:root { color-scheme: light dark; supported-color-schemes: light dark; }
.${CLASS.logoDark} { display: none; }
@media (max-width: 480px) {
  .${CLASS.shell} { padding: 16px 10px !important; }
  .${CLASS.card} { padding: 28px 22px !important; }
}
@media (prefers-color-scheme: dark) {
  .${CLASS.canvas}, body { background-color: ${darkColors.background} !important; }
  .${CLASS.card} { background-color: ${darkColors.card} !important; border-color: ${darkColors.border} !important; }
  .${CLASS.foreground} { color: ${darkColors.foreground} !important; }
  .${CLASS.body} { color: ${darkColors.body} !important; }
  .${CLASS.muted} { color: ${darkColors.muted} !important; }
  .${CLASS.link} { color: ${darkColors.foreground} !important; }
  .${CLASS.surface} { background-color: ${darkColors.surface} !important; border-color: ${darkColors.border} !important; }
  .${CLASS.code} { color: ${darkColors.foreground} !important; }
  .${CLASS.button} { background-color: ${darkColors.primary} !important; color: ${darkColors.onPrimary} !important; }
  .${CLASS.hr} { border-color: ${darkColors.border} !important; }
  .${CLASS.chip} { background-color: transparent !important; background-image: none !important; }
  .${CLASS.logoLight} { display: none !important; }
  .${CLASS.logoDark} { display: block !important; max-height: none !important; }
}
[data-ogsb] .${CLASS.canvas} { background-color: ${darkColors.background} !important; }
[data-ogsb] .${CLASS.card} { background-color: ${darkColors.card} !important; }
[data-ogsb] .${CLASS.surface} { background-color: ${darkColors.surface} !important; }
[data-ogsb] .${CLASS.button} { background-color: ${darkColors.primary} !important; }
[data-ogsb] .${CLASS.chip} { background-color: transparent !important; background-image: none !important; }
[data-ogsc] .${CLASS.foreground}, [data-ogsc] .${CLASS.link}, [data-ogsc] .${CLASS.code} { color: ${darkColors.foreground} !important; }
[data-ogsc] .${CLASS.body} { color: ${darkColors.body} !important; }
[data-ogsc] .${CLASS.muted} { color: ${darkColors.muted} !important; }
[data-ogsc] .${CLASS.button} { color: ${darkColors.onPrimary} !important; }
[data-ogsc] .${CLASS.logoLight} { display: none !important; }
[data-ogsc] .${CLASS.logoDark} { display: block !important; max-height: none !important; }
`
	.trim()
	.replaceAll("\n", " ");

export const styles = {
	body: {
		backgroundColor: colors.background,
		color: colors.foreground,
		fontFamily: fonts.sans,
		margin: 0,
		padding: 0,
		WebkitTextSizeAdjust: "100%",
	},
	button: {
		backgroundColor: colors.primary,
		borderRadius: radius.control,
		color: colors.onPrimary,
		display: "inline-block",
		fontFamily: fonts.sans,
		fontSize: "15px",
		fontWeight: 500,
		lineHeight: "20px",
		padding: "13px 22px",
		textDecoration: "none",
	},
	/** The full-width table behind the card (the body's colour again). */
	canvas: {
		backgroundColor: colors.background,
		color: colors.foreground,
		fontFamily: fonts.sans,
	},
	card: {
		backgroundColor: colors.card,
		border: `1px solid ${colors.border}`,
		borderRadius: radius.card,
		padding: "36px 36px 32px",
	},
	chip: {
		backgroundColor: "#ffffff",
		backgroundImage: "linear-gradient(#ffffff, #ffffff)",
		borderRadius: radius.chip,
		padding: "6px 8px",
	},
	code: {
		color: colors.foreground,
		fontFamily: fonts.mono,
		fontSize: "34px",
		fontWeight: 600,
		letterSpacing: "0.28em",
		lineHeight: "40px",
		margin: 0,
		// Letter spacing also follows the last digit; pad the left to match.
		paddingLeft: "0.28em",
		textAlign: "center",
	},
	codeBox: {
		backgroundColor: colors.surface,
		border: `1px solid ${colors.border}`,
		borderRadius: radius.card,
		margin: "4px 0 20px",
		padding: "22px 16px",
	},
	container: {
		margin: "0 auto",
		maxWidth: "560px",
		width: "100%",
	},
	detailLabel: {
		color: colors.muted,
		fontFamily: fonts.mono,
		fontSize: "12px",
		letterSpacing: "0.02em",
		lineHeight: "20px",
		margin: 0,
		paddingRight: "16px",
		verticalAlign: "top",
		whiteSpace: "nowrap",
		width: "1%",
	},
	details: {
		backgroundColor: colors.surface,
		border: `1px solid ${colors.border}`,
		borderRadius: radius.card,
		margin: "4px 0 24px",
		padding: "14px 20px",
	},
	detailValue: {
		color: colors.foreground,
		fontSize: "14px",
		lineHeight: "20px",
		margin: 0,
		verticalAlign: "top",
		wordBreak: "break-word",
	},
	footer: {
		color: colors.muted,
		fontSize: "12px",
		lineHeight: "18px",
		margin: "0 0 8px",
		textAlign: "center",
	},
	footerLink: { color: colors.muted, textDecoration: "underline" },
	heading: {
		color: colors.foreground,
		fontFamily: fonts.sans,
		fontSize: "26px",
		fontWeight: 600,
		letterSpacing: "-0.025em",
		lineHeight: "32px",
		margin: "0 0 20px",
	},
	hr: {
		borderColor: colors.border,
		borderStyle: "solid",
		borderWidth: "1px 0 0",
		margin: "28px 0 20px",
	},
	kicker: {
		color: colors.muted,
		fontFamily: fonts.mono,
		fontSize: "12px",
		fontWeight: 500,
		letterSpacing: "0.08em",
		lineHeight: "16px",
		margin: "32px 0 10px",
		textTransform: "uppercase",
	},
	link: { color: colors.foreground, textDecoration: "underline" },
	linkBox: {
		backgroundColor: colors.surface,
		border: `1px solid ${colors.border}`,
		borderRadius: radius.control,
		margin: "0 0 20px",
		padding: "12px 14px",
	},
	linkBoxText: {
		color: colors.foreground,
		fontFamily: fonts.mono,
		fontSize: "12px",
		lineHeight: "18px",
		margin: 0,
		wordBreak: "break-all",
	},
	muted: {
		color: colors.muted,
		fontSize: "13px",
		lineHeight: "20px",
		margin: "0 0 10px",
	},
	paragraph: {
		color: colors.body,
		fontSize: "15px",
		lineHeight: "24px",
		margin: "0 0 16px",
	},
	shell: {
		padding: "40px 16px",
	},
	small: {
		color: colors.muted,
		fontSize: "13px",
		lineHeight: "20px",
		margin: "0 0 8px",
	},
	wordmark: {
		color: colors.foreground,
		fontFamily: fonts.sans,
		fontSize: "20px",
		fontWeight: 600,
		letterSpacing: "-0.03em",
		lineHeight: "24px",
		margin: 0,
	},
} as const satisfies Record<string, CSSProperties>;

/** The logo's size in emails; the PNGs are 2088 x 464. */
export const LOGO_WIDTH = 108;
export const LOGO_HEIGHT = 24;
