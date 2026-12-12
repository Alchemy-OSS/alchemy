/** @jsxImportSource react */
import {
	ActionButton,
	type Detail,
	Details,
	Muted,
	Paragraph,
} from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDate, formatMoney } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface PaymentReceivedProps extends BaseEmailProps {
	/** Minor units (cents); left out when unknown. */
	amountCents?: number | null;
	currency?: string | null;
	paidAt: Date;
	planName: string;
	serverName: string;
	serverUrl: string;
	timeZone?: string;
}

function rows(props: PaymentReceivedProps): Detail[] {
	const list: Detail[] = [
		{ label: "Server", value: props.serverName },
		{ label: "Plan", value: props.planName },
	];
	if (typeof props.amountCents === "number" && props.currency) {
		list.push({
			label: "Amount",
			value: formatMoney(props.amountCents, props.currency),
		});
	}
	list.push({ label: "Paid", value: formatDate(props.paidAt, props.timeZone) });
	return list;
}

/** First payment of a server (`billing.paid`): it is being set up. */
export function PaymentReceived(props: PaymentReceivedProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Payment received"
			kicker="Billing"
			preview={`Thanks. "${props.serverName}" is being set up now.`}
			tone="good"
		>
			<Paragraph>
				Thanks, that went through. Your server is being set up now and is
				usually ready to play in a few minutes.
			</Paragraph>
			<Details rows={rows(props)} />
			<ActionButton href={props.serverUrl}>Open the server</ActionButton>
			<Muted>
				Your invoice comes in a separate email from our payment provider.
			</Muted>
		</EmailLayout>
	);
}

export const renderPaymentReceived = defineEmail(
	"payment-received",
	PaymentReceived,
	(props) => `Payment received for "${props.serverName}"`
);
