/** @jsxImportSource react */
import {
	ActionButton,
	Greeting,
	Muted,
	Paragraph,
	Strong,
} from "../components/blocks";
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
			kicker="Account"
			preview={`Your ${brand.name} account will be deleted on ${date}. Changed your mind? There's time.`}
			tone="warn"
		>
			<Greeting name={props.name} />
			<Paragraph>
				We got your request to delete your {brand.name} account. Your servers
				are shut down and removed now, and the account itself goes for good on{" "}
				<Strong>{date}</Strong>.
			</Paragraph>
			<Paragraph>Changed your mind? You can keep it until then.</Paragraph>
			<ActionButton href={props.cancelUrl}>Keep my account</ActionButton>
			<Muted>
				Didn't ask for this? Keep your account and change your password right
				away.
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
