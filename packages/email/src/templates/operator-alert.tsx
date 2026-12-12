/** @jsxImportSource react */
import { Text } from "@react-email/components";

import { EmailLayout } from "../components/layout";
import { CLASS, styles } from "../components/theme";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface OperatorAlertProps extends BaseEmailProps {
	/** The alert as written for the operators; paragraphs split on a blank line. */
	message: string;
	/** Also the subject ("[Alchemy ALERT] ..." or a plain title). */
	title: string;
}

const PARAGRAPH_BREAK = /\n{2,}/;

/** One paragraph of the alert; single line breaks stay line breaks. */
function AlertParagraph({ text }: { text: string }) {
	const lines = text.split("\n");
	return (
		<Text className={CLASS.body} style={styles.paragraph}>
			{lines.map((line, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: static lines, never reordered
				<span key={index}>
					{index > 0 ? <br /> : null}
					{line}
				</span>
			))}
		</Text>
	);
}

/**
 * Platform alert to the operators (ADMIN_EMAILS): capacity, watchdog,
 * stale usage. Plain and factual, no personality, no button.
 */
export function OperatorAlert(props: OperatorAlertProps) {
	const brand = brandOf(props);
	const paragraphs = props.message
		.trim()
		.split(PARAGRAPH_BREAK)
		.filter((paragraph) => paragraph.trim().length > 0);
	return (
		<EmailLayout
			brand={brand}
			heading={props.title}
			kicker="Operator alert"
			preview={paragraphs[0] ?? props.title}
			reason={`You're getting this because this address is an operator of ${brand.name} (ADMIN_EMAILS).`}
			tone="bad"
		>
			{paragraphs.map((paragraph, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: static paragraphs, never reordered
				<AlertParagraph key={index} text={paragraph} />
			))}
		</EmailLayout>
	);
}

export const renderOperatorAlert = defineEmail(
	"operator-alert",
	OperatorAlert,
	(props) => props.title
);
