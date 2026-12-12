/** @jsxImportSource react */
import {
	ActionButton,
	ItemList,
	Muted,
	Paragraph,
	Strong,
} from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface StaticIpNoticeProps extends BaseEmailProps {
	/** How the owner's servers are billed. */
	mode: "subscription" | "usage";
	/** The add-on's price in words, e.g. "0.7 cents per hour (at most $4.99 a month)". */
	priceText: string;
	/** Names of the owner's servers with a free Floating IP. */
	serverNames: readonly string[];
	/** The servers list. */
	settingsUrl: string;
	startsAt: Date;
}

function utcDay(date: Date): string {
	return date.toISOString().slice(0, 10);
}

/**
 * Pre-v5 servers kept a free static IP; it starts being billed (usage
 * billing) or ends (subscription billing) after a notice period.
 */
export function StaticIpNotice(props: StaticIpNoticeProps) {
	const brand = brandOf(props);
	const day = utcDay(props.startsAt);
	const usage = props.mode === "usage";
	return (
		<EmailLayout
			brand={brand}
			heading={
				usage
					? "Your static IP stops being free"
					: "Your free static IP is ending"
			}
			kicker="Billing"
			preview={
				usage
					? `From ${day} the static address is billed at ${props.priceText}.`
					: `On ${day} the free static address ends. Nothing is charged.`
			}
			tone="warn"
		>
			<Paragraph>
				These servers were created before the Static IP add-on existed, so they
				kept a static IP address for free. Thanks for being early.
			</Paragraph>
			<ItemList items={props.serverNames} />
			{usage ? (
				<Paragraph>
					From <Strong>{day}</Strong> (UTC) the address is billed at{" "}
					{props.priceText} with the rest of your usage. Nothing changes on your
					side. Don't need a static address? Turn it off under Settings, Static
					IP, and nothing is billed.
				</Paragraph>
			) : (
				<Paragraph>
					On <Strong>{day}</Strong> (UTC) the free static address ends. The
					Static IP add-on is billed by the running hour, which a monthly
					subscription can't carry, so from that day each of these servers gets
					a new address every time it wakes, and wake-on-connect turns off.
				</Paragraph>
			)}
			<ActionButton href={props.settingsUrl}>Open my servers</ActionButton>
			{usage ? null : <Muted>Nothing is charged for this change.</Muted>}
		</EmailLayout>
	);
}

export const renderStaticIpNotice = defineEmail(
	"static-ip-notice",
	StaticIpNotice,
	(props) =>
		props.mode === "usage"
			? `Your static IP address will cost ${props.priceText} from ${utcDay(props.startsAt)}`
			: `Your free static IP address ends on ${utcDay(props.startsAt)}`
);
