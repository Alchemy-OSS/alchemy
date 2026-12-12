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

/** The parts of html-to-text's formatter API `listItem` uses (it ships no types). */
interface TextBuilder {
	addInline: (text: string) => void;
	closeBlock: (options: { trailingLineBreaks: number }) => void;
	openBlock: (options: { leadingLineBreaks: number }) => void;
}
interface TextElement {
	children: unknown[];
}
type TextWalk = (nodes: unknown[], builder: TextBuilder) => void;

/**
 * Plain text tweaks: headings keep their case, detail cards (label and
 * value rows, `table.email-details`) print as aligned columns, and list
 * rows as "- item".
 */
const TEXT_OPTIONS = {
	htmlToTextOptions: {
		formatters: {
			/** An `ItemList` row as "- item", one per line. */
			listItem: (elem: TextElement, walk: TextWalk, builder: TextBuilder) => {
				builder.openBlock({ leadingLineBreaks: 1 });
				builder.addInline("- ");
				walk(elem.children, builder);
				builder.closeBlock({ trailingLineBreaks: 1 });
			},
		},
		selectors: [
			{ format: "listItem", selector: "p.em-item" },
			{ format: "heading", options: { uppercase: false }, selector: "h1" },
			{ format: "dataTable", selector: "table.email-details" },
			{
				format: "anchor",
				options: { ignoreHref: true },
				selector: "a.em-plain",
			},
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
