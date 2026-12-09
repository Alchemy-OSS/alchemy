import { Greeting, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDate } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface AccountDeletedProps extends BaseEmailProps {
	deletedAt: Date;
	name?: string | null;
	timeZone?: string;
}

/** The account was purged after the grace period. */
export function AccountDeleted(props: AccountDeletedProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your account was deleted"
			preview={`Your ${brand.name} account and its data are gone.`}
			reason={`You get this email because you had an account with ${brand.name}.`}
		>
			<Greeting name={props.name} />
			<Paragraph>
				Your {brand.name} account was deleted on{" "}
				{formatDate(props.deletedAt, props.timeZone)}, as you asked. Your
				servers and account data are gone. This is the last email you get from
				us.
			</Paragraph>
			<Paragraph>
				Thanks for playing with us. You are welcome back any time with a new
				account.
			</Paragraph>
			<Muted>
				If you did not ask for this, contact us through the Help link below.
			</Muted>
		</EmailLayout>
	);
}

export const renderAccountDeleted = defineEmail(
	"account-deleted",
	AccountDeleted,
	(_props, brand) => `Your ${brand.name} account was deleted`
);
