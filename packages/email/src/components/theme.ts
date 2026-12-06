import type { CSSProperties } from "react";

/**
 * The one theme of every Alchemy email, from the site's tokens
 * (packages/ui/src/styles/tokens.css, light): a white canvas, near-black ink,
 * #f5f5f5 surfaces, hairline #ebebeb borders, the 14px control radius and
 * the 20px card radius. Geist is the site's sans; mail clients without it
 * fall back to the system sans. Inline styles only: email clients drop
 * stylesheets.
 */
export const colors = {
	background: "#ffffff",
	border: "#ebebeb",
	foreground: "#0a0a0a",
	muted: "#636363",
	onPrimary: "#fafafa",
	primary: "#0a0a0a",
	surface: "#f5f5f5",
} as const;

export const fonts = {
	mono: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
	sans: 'Geist, "Geist Fallback", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
} as const;

const radius = { card: "20px", control: "14px" } as const;

export const styles = {
	body: {
		backgroundColor: colors.background,
		color: colors.foreground,
		fontFamily: fonts.sans,
		margin: 0,
		padding: "32px 0",
	},
	button: {
		backgroundColor: colors.primary,
		borderRadius: radius.control,
		color: colors.onPrimary,
		display: "inline-block",
		fontSize: "15px",
		fontWeight: 500,
		lineHeight: "20px",
		padding: "12px 20px",
		textDecoration: "none",
	},
	code: {
		color: colors.foreground,
		fontFamily: fonts.mono,
		fontSize: "32px",
		fontWeight: 600,
		letterSpacing: "0.3em",
		lineHeight: "40px",
		margin: 0,
		// Letter spacing also follows the last digit; pad the left to match.
		paddingLeft: "0.3em",
		textAlign: "center",
	},
	codeBox: {
		backgroundColor: colors.surface,
		borderRadius: radius.card,
		margin: "8px 0 24px",
		padding: "24px 16px",
	},
	container: {
		margin: "0 auto",
		maxWidth: "520px",
		padding: "0 24px",
	},
	detailLabel: {
		color: colors.muted,
		fontSize: "13px",
		lineHeight: "20px",
		margin: 0,
		paddingRight: "16px",
		verticalAlign: "top",
		whiteSpace: "nowrap",
		width: "1%",
	},
	details: {
		backgroundColor: colors.surface,
		borderRadius: radius.card,
		margin: "8px 0 24px",
		padding: "16px 20px",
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
		margin: "0 0 6px",
	},
	footerLink: { color: colors.muted, textDecoration: "underline" },
	heading: {
		color: colors.foreground,
		fontSize: "24px",
		fontWeight: 600,
		letterSpacing: "-0.02em",
		lineHeight: "32px",
		margin: "32px 0 16px",
	},
	hr: {
		borderColor: colors.border,
		borderTopWidth: "1px",
		margin: "32px 0 20px",
	},
	link: { color: colors.foreground, textDecoration: "underline" },
	linkFallback: {
		color: colors.muted,
		fontSize: "13px",
		lineHeight: "20px",
		margin: "0 0 16px",
		wordBreak: "break-all",
	},
	muted: {
		color: colors.muted,
		fontSize: "13px",
		lineHeight: "20px",
		margin: "0 0 12px",
	},
	paragraph: {
		color: colors.foreground,
		fontSize: "15px",
		lineHeight: "24px",
		margin: "0 0 16px",
	},
	wordmark: {
		color: colors.foreground,
		fontSize: "18px",
		fontWeight: 600,
		letterSpacing: "-0.02em",
		lineHeight: "26px",
		margin: 0,
	},
} as const satisfies Record<string, CSSProperties>;

/** The logo's width in emails; the PNG is 2088 x 464. */
export const LOGO_WIDTH = 108;
export const LOGO_HEIGHT = 24;
