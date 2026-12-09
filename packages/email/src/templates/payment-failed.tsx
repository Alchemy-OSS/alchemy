import { ActionButton, Muted, Paragraph } from "../components/blocks";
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
			heading="Your payment failed"
			preview={`"${props.serverName}" is paused until the payment goes through.`}
		>
			<Paragraph>
				We could not take the payment for <strong>{props.serverName}</strong>,
				so the server is paused. Your game data is safe.
			</Paragraph>
			<Paragraph>
				Update your payment method and the server can start again.
			</Paragraph>
			<ActionButton href={props.billingUrl}>Update payment</ActionButton>
			<Muted>If you already fixed this, you can ignore this email.</Muted>
		</EmailLayout>
	);
}

export const renderPaymentFailed = defineEmail(
	"payment-failed",
	PaymentFailed,
	(props) => `Payment failed: "${props.serverName}" is paused`
);
