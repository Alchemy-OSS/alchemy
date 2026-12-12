/** @jsxImportSource react */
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
			heading="Your account is deleted"
			kicker="Account"
			preview={`Your ${brand.name} account and its data are gone. Thanks for playing.`}
			reason={`You're getting this because you had an account with ${brand.name}.`}
		>
			<Greeting name={props.name} />
			<Paragraph>
				As you asked, your {brand.name} account was deleted on{" "}
				{formatDate(props.deletedAt, props.timeZone)}. Your servers, worlds and
				account data are gone. This is the last email you'll get from us.
			</Paragraph>
			<Paragraph>
				Thanks for playing with us. If the itch comes back, a new account takes
				a minute.
			</Paragraph>
			<Muted>Didn't ask for this? Get in touch with support right away.</Muted>
		</EmailLayout>
	);
}

export const renderAccountDeleted = defineEmail(
	"account-deleted",
	AccountDeleted,
	(_props, brand) => `Your ${brand.name} account was deleted`
);
