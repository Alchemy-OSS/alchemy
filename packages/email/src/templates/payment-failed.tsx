/** @jsxImportSource react */
import { ActionButton, Muted, Paragraph, Strong } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface PaymentFailedProps extends BaseEmailProps {
	/** Where the payment method is updated. */
	billingUrl: string;
	serverName: string;
}

/** A payment failed and the server was paused (`billing.suspended`). */
export function PaymentFailed(props: PaymentFailedProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your payment didn't go through"
			kicker="Billing"
			preview={`"${props.serverName}" is paused until the payment goes through. Its world is safe.`}
			tone="bad"
		>
			<Paragraph>
				We couldn't take the payment for <Strong>{props.serverName}</Strong>, so
				the server is paused. Its world and settings are safe.
			</Paragraph>
			<Paragraph>
				Update your payment method and it can start again, right where you left
				off.
			</Paragraph>
			<ActionButton href={props.billingUrl}>Update payment</ActionButton>
			<Muted>
				Usually it's an expired card or a bank being careful. It happens.
			</Muted>
		</EmailLayout>
	);
}

export const renderPaymentFailed = defineEmail(
	"payment-failed",
	PaymentFailed,
	(props) => `Payment failed: "${props.serverName}" is paused`
);
