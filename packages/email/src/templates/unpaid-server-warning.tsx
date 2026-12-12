/** @jsxImportSource react */
import { ActionButton, Muted, Paragraph, Strong } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface UnpaidServerWarningProps extends BaseEmailProps {
	/** Days the final backup is kept; 0 means there is none. */
	backupRetentionDays: number;
	deletionAt: Date;
	/** Server settings, where the invoice is paid or the plan renewed. */
	payUrl: string;
	serverName: string;
}

/** ISO day in UTC, as the unpaid grace rule counts it. */
function utcDay(date: Date): string {
	return date.toISOString().slice(0, 10);
}

/** A suspended, unpaid server that will be deleted (`billing.unpaid_warning`). */
export function UnpaidServerWarning(props: UnpaidServerWarningProps) {
	const brand = brandOf(props);
	const day = utcDay(props.deletionAt);
	return (
		<EmailLayout
			brand={brand}
			heading="Your server will be deleted unless it's paid"
			kicker="Billing"
			preview={`"${props.serverName}" is suspended. Pay before ${day} and nothing is lost.`}
			tone="bad"
		>
			<Paragraph>
				<Strong>{props.serverName}</Strong> is suspended because it's no longer
				paid: a payment didn't go through, or its subscription ended.
			</Paragraph>
			<Paragraph>
				If it's still unpaid on <Strong>{day}</Strong> (UTC), the server is
				deleted for good.{" "}
				{props.backupRetentionDays > 0
					? `Before that we make a final backup of its files and keep it for ${props.backupRetentionDays} days. Contact support in that time if you want it back.`
					: "Its files go with it and can't be restored."}
			</Paragraph>
			<Paragraph>
				To keep it, pay the open invoice, update your payment method or renew
				the subscription.
			</Paragraph>
			<ActionButton href={props.payUrl}>Keep my server</ActionButton>
			<Muted>
				As soon as the payment goes through, the server is unlocked and nothing
				is deleted.
			</Muted>
		</EmailLayout>
	);
}

export const renderUnpaidServerWarning = defineEmail(
	"unpaid-server-warning",
	UnpaidServerWarning,
	(props) =>
		`Your server "${props.serverName}" will be deleted on ${utcDay(props.deletionAt)} unless it is paid`
);
