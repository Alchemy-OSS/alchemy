/** @jsxImportSource react */
import {
	ActionButton,
	Details,
	Greeting,
	Paragraph,
} from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDateTime, maskEmail } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface EmailChangeNoticeProps extends BaseEmailProps {
	name?: string | null;
	/** The new address; shown masked. */
	newEmail: string;
	requestedAt: Date;
	securityUrl: string;
	timeZone?: string;
}

/** Email change: a heads-up to the old address. */
export function EmailChangeNotice(props: EmailChangeNoticeProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your email is changing"
			kicker="Security"
			preview={`Someone asked to move your ${brand.name} account to a new address.`}
			tone="warn"
		>
			<Greeting name={props.name} />
			<Paragraph>
				Someone asked to move your {brand.name} account to a new email address.
				It switches over once the new address is confirmed.
			</Paragraph>
			<Details
				rows={[
					{ label: "New email", value: maskEmail(props.newEmail) },
					{
						label: "Asked",
						value: formatDateTime(props.requestedAt, props.timeZone),
					},
				]}
			/>
			<Paragraph>
				Was it you? Then you're all set. If not, change your password now and
				sign out the devices you don't recognise.
			</Paragraph>
			<ActionButton href={props.securityUrl}>Review security</ActionButton>
		</EmailLayout>
	);
}

export const renderEmailChangeNotice = defineEmail(
	"email-change-notice",
	EmailChangeNotice,
	(_props, brand) => `Your ${brand.name} email is changing`
);
