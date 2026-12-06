import {
	Body,
	Container,
	Head,
	Heading,
	Hr,
	Html,
	Img,
	Link,
	Preview,
	Text,
} from "@react-email/components";
import type { ReactNode } from "react";

import type { EmailBrand } from "./brand";
import { LOGO_HEIGHT, LOGO_WIDTH, styles } from "./theme";

export interface EmailLayoutProps {
	brand: EmailBrand;
	children: ReactNode;
	heading: string;
	/** Inbox preview line, shown next to the subject. */
	preview: string;
	/**
	 * Why the recipient gets this email, in the footer. Defaults to "You
	 * get this email because you have an account with <brand>."
	 */
	reason?: string;
}

function Logo({ brand }: { brand: EmailBrand }) {
	if (brand.logoUrl) {
		return (
			<Link data-skip-in-text="true" href={brand.webUrl}>
				<Img
					alt={brand.name}
					height={LOGO_HEIGHT}
					src={brand.logoUrl}
					width={LOGO_WIDTH}
				/>
			</Link>
		);
	}
	return <Text style={styles.wordmark}>{brand.name}</Text>;
}

function Footer({ brand, reason }: { brand: EmailBrand; reason: string }) {
	return (
		<>
			<Hr style={styles.hr} />
			<Text style={styles.footer}>{reason}</Text>
			<Text style={styles.footer}>
				<Link href={brand.webUrl} style={styles.footerLink}>
					{brand.name}
				</Link>
				{brand.supportUrl ? (
					<>
						{" · "}
						<Link href={brand.supportUrl} style={styles.footerLink}>
							Help
						</Link>
					</>
				) : null}
			</Text>
		</>
	);
}

/**
 * Shell of every email: logo, heading, body, then a hairline and a short
 * footer saying why the mail came and where to get help.
 */
export function EmailLayout({
	brand,
	children,
	heading,
	preview,
	reason,
}: EmailLayoutProps) {
	return (
		<Html lang="en">
			<Head>
				<meta content="light" name="color-scheme" />
				<meta content="light" name="supported-color-schemes" />
			</Head>
			<Preview>{preview}</Preview>
			<Body style={styles.body}>
				<Container style={styles.container}>
					<Logo brand={brand} />
					<Heading as="h1" style={styles.heading}>
						{heading}
					</Heading>
					{children}
					<Footer
						brand={brand}
						reason={
							reason ??
							`You get this email because you have an account with ${brand.name}.`
						}
					/>
				</Container>
			</Body>
		</Html>
	);
}
