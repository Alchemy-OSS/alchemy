import { ActionButton, Greeting, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDate } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface AccountDeletionScheduledProps extends BaseEmailProps {
	/** Account page where the deletion can be canceled. */
	cancelUrl: string;
	name?: string | null;
	purgeAt: Date;
	timeZone?: string;
}

/** The account asked to be deleted; the purge waits out the grace period. */
export function AccountDeletionScheduled(props: AccountDeletionScheduledProps) {
	const brand = brandOf(props);
	const date = formatDate(props.purgeAt, props.timeZone);
	return (
		<EmailLayout
			brand={brand}
			heading="Your account will be deleted"
			preview={`Your ${brand.name} account will be deleted on ${date}.`}
		>
			<Greeting name={props.name} />
			<Paragraph>
				We got your request to delete your {brand.name} account. Your servers
				are shut down and removed now. The account itself is deleted for good on{" "}
				{date}.
			</Paragraph>
			<Paragraph>
				Changed your mind? You can keep your account until then.
			</Paragraph>
			<ActionButton href={props.cancelUrl}>Keep my account</ActionButton>
			<Muted>
				If you did not ask for this, keep your account and change your password
				right away.
			</Muted>
		</EmailLayout>
	);
}

export const renderAccountDeletionScheduled = defineEmail(
	"account-deletion-scheduled",
	AccountDeletionScheduled,
	(props, brand) =>
		`Your ${brand.name} account will be deleted on ${formatDate(props.purgeAt, props.timeZone)}`
);
