/** @jsxImportSource react */
import { ActionButton, Details, Paragraph, Strong } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDate } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface PriceChangeLine {
	/** "Medium plan, per month", "Static IP, per month". */
	label: string;
	/** Formatted prices, e.g. "$42.99". */
	next: string;
	now: string;
}

export interface PriceChangeProps extends BaseEmailProps {
	effectiveAt: Date;
	lines: readonly PriceChangeLine[];
	/** Days of notice: the new price starts at the first renewal this far out. */
	noticeDays?: number;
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
			kicker="Billing"
			preview={`New prices for "${props.serverName}" from ${date}. Here's the short version.`}
			tone="warn"
		>
			<Paragraph>
				Our data center provider raised what it charges us, so the price of{" "}
				<Strong>{props.serverName}</Strong> goes up from <Strong>{date}</Strong>
				{props.noticeDays
					? `, the first renewal at least ${props.noticeDays} days from today`
					: ""}
				. Until then you keep paying today's price.
			</Paragraph>
			<Details
				rows={props.lines.map((line) => ({
					label: line.label,
					value: `${line.now} now, ${line.next} from ${date}`,
				}))}
			/>
			<Paragraph>
				Your server keeps running exactly as it does now. Not into it? Change
				the plan or stop the server any time before then.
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
