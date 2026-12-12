/** @jsxImportSource react */
import {
	ActionButton,
	type Detail,
	Details,
	Greeting,
	Paragraph,
} from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDateTime } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface NewSignInProps extends BaseEmailProps {
	/** "Chrome on Windows", from the user agent. */
	device: string;
	ipAddress?: string | null;
	/** Approximate place ("Singapore"); left out when unknown. */
	location?: string | null;
	name?: string | null;
	/** Account security page, where sessions can be signed out. */
	securityUrl: string;
	signedInAt: Date;
	timeZone?: string;
}

function rows(props: NewSignInProps): Detail[] {
	const list: Detail[] = [
		{ label: "Device", value: props.device },
		{ label: "When", value: formatDateTime(props.signedInAt, props.timeZone) },
	];
	if (props.location) {
		list.push({ label: "Near", value: props.location });
	}
	if (props.ipAddress) {
		list.push({ label: "IP address", value: props.ipAddress });
	}
	return list;
}

/** A sign-in from a device the account has not used before. */
export function NewSignIn(props: NewSignInProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="New sign-in to your account"
			kicker="Security"
			preview={`Your ${brand.name} account was just used on ${props.device}.`}
			tone="warn"
		>
			<Greeting name={props.name} />
			<Paragraph>
				Your {brand.name} account was just used on a device we haven't seen
				before. New laptop? Then carry on.
			</Paragraph>
			<Details rows={rows(props)} />
			<Paragraph>
				Not you? Sign that device out and change your password now.
			</Paragraph>
			<ActionButton href={props.securityUrl}>Review sign-ins</ActionButton>
		</EmailLayout>
	);
}

export const renderNewSignIn = defineEmail(
	"new-sign-in",
	NewSignIn,
	(_props, brand) => `New sign-in to your ${brand.name} account`
);
