import { ActionButton, Details, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDate } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface PriceChangeLine {
	/** "Server plan", "Static IP". */
	label: string;
	/** Formatted prices, e.g. "US$12.00 a month". */
	next: string;
	now: string;
}

export interface PriceChangeProps extends BaseEmailProps {
	effectiveAt: Date;
	lines: readonly PriceChangeLine[];
	serverName: string;
	settingsUrl: string;
	timeZone?: string;
}

/** A price rise of a running server, sent ahead (`billing.price_notice`). */
export function PriceChange(props: PriceChangeProps) {
	const brand = brandOf(props);
	const date = formatDate(props.effectiveAt, props.timeZone);
	return (
		<EmailLayout
			brand={brand}
			heading="Your server's price is changing"
			preview={`New prices for "${props.serverName}" from ${date}.`}
		>
			<Paragraph>
				Our data center provider raised what it charges us, so the price of{" "}
				<strong>{props.serverName}</strong> goes up from {date}. Until then you
				keep paying today's price.
			</Paragraph>
			<Details
				rows={props.lines.map((line) => ({
					label: line.label,
					value: `${line.now} now, ${line.next} from ${date}`,
				}))}
			/>
			<Paragraph>
				Your server keeps running as it does now. You can change the plan or
				stop the server any time before then.
			</Paragraph>
			<ActionButton href={props.settingsUrl}>Open server settings</ActionButton>
		</EmailLayout>
	);
}

export const renderPriceChange = defineEmail(
	"price-change",
	PriceChange,
	(props) =>
		`Price change for your server "${props.serverName}" from ${formatDate(props.effectiveAt, props.timeZone)}`
);
