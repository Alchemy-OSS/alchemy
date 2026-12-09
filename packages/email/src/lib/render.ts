import { render } from "@react-email/render";
import { createElement, type FunctionComponent } from "react";

import { DEFAULT_EMAIL_BRAND, type EmailBrand } from "../components/brand";

/** What every `render*` helper returns: ready for `EmailProvider.send`. */
export interface RenderedEmail {
	html: string;
	subject: string;
	/** Template name, for logs and idempotency keys. */
	template: string;
	text: string;
}

/** Props every template takes. */
export interface BaseEmailProps {
	/** Defaults to Alchemy's own brand. */
	brand?: EmailBrand;
}

export function brandOf(props: BaseEmailProps): EmailBrand {
	return props.brand ?? DEFAULT_EMAIL_BRAND;
}

/**
 * Plain text tweaks: headings keep their case, and detail cards (label and
 * value rows, `table.email-details`) print as aligned columns.
 */
const TEXT_OPTIONS = {
	htmlToTextOptions: {
		selectors: [
			{ format: "heading", options: { uppercase: false }, selector: "h1" },
			{ format: "dataTable", selector: "table.email-details" },
		],
	},
	plainText: true,
} as const;

/** Render an element to HTML and plain text. */
export async function renderEmail(
	element: Parameters<typeof render>[0],
	subject: string,
	template: string
): Promise<RenderedEmail> {
	const [html, text] = await Promise.all([
		render(element),
		render(element, TEXT_OPTIONS),
	]);
	return { html, subject, template, text: text.trim() };
}

/**
 * A template's `render*` helper: renders `Component` with the props and
 * names the subject. `template` is the stable name used in logs.
 */
export function defineEmail<P extends BaseEmailProps>(
	template: string,
	Component: FunctionComponent<P>,
	subject: (props: P, brand: EmailBrand) => string
): (props: P) => Promise<RenderedEmail> {
	return (props) =>
		renderEmail(
			createElement(Component, props),
			subject(props, brandOf(props)),
			template
		);
}
