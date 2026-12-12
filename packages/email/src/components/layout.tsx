/** @jsxImportSource react */
import {
	Container,
	Head,
	Heading,
	Html,
	Img,
	Link,
	Preview,
	Section,
	Text,
} from "@react-email/components";
import type { ReactNode } from "react";

import type { EmailBrand } from "./brand";
import {
	CLASS,
	DARK_CSS,
	FONT_STYLESHEET_URL,
	LOGO_HEIGHT,
	LOGO_WIDTH,
	styles,
	type Tone,
	tones,
} from "./theme";

export interface EmailLayoutProps {
	brand: EmailBrand;
	children: ReactNode;
	heading: string;
	/**
	 * One or two words over the heading that file the email ("Sign in",
	 * "Billing", "Your server"), in mono caps like the site's labels.
	 */
	kicker: string;
	/** Inbox preview line, shown next to the subject. */
	preview: string;
	/**
	 * Why the recipient gets this email, in the footer. Defaults to "You're
	 * getting this because you have an account with <brand>."
	 */
	reason?: string;
	/** Colour of the dot before the kicker; neutral grey by default. */
	tone?: Tone;
}

const HIDDEN_DARK_LOGO = {
	border: 0,
	display: "none",
	maxHeight: 0,
	msoHide: "all",
	outline: "none",
	overflow: "hidden",
} as const;

/**
 * The brand's logo, or its name as a wordmark. The black logo sits on a
 * white chip (invisible on the white card); dark-mode clients that read
 * the stylesheet swap in the white logo and drop the chip, and Gmail's
 * forced dark mode keeps the chip white, so the logo never vanishes.
 */
function Logo({ brand }: { brand: EmailBrand }) {
	if (!brand.logoUrl) {
		return (
			<Text className={CLASS.foreground} style={styles.wordmark}>
				<Link
					className={`${CLASS.foreground} ${CLASS.plain}`}
					href={brand.webUrl}
					style={{ color: "inherit", textDecoration: "none" }}
				>
					{brand.name}
				</Link>
			</Text>
		);
	}
	return (
		<table
			border={0}
			cellPadding={0}
			cellSpacing={0}
			data-skip-in-text="true"
			role="presentation"
			style={{ marginLeft: "-8px" }}
		>
			<tbody>
				<tr>
					<td className={CLASS.chip} style={styles.chip}>
						<Link href={brand.webUrl} style={{ display: "block" }}>
							<Img
								alt={brand.name}
								className={CLASS.logoLight}
								height={LOGO_HEIGHT}
								src={brand.logoUrl}
								style={{ border: 0, display: "block", outline: "none" }}
								width={LOGO_WIDTH}
							/>
							{brand.logoDarkUrl ? (
								<Img
									alt={brand.name}
									className={CLASS.logoDark}
									height={LOGO_HEIGHT}
									src={brand.logoDarkUrl}
									style={HIDDEN_DARK_LOGO}
									width={LOGO_WIDTH}
								/>
							) : null}
						</Link>
					</td>
				</tr>
			</tbody>
		</table>
	);
}

function Kicker({ text, tone }: { text: string; tone: Tone }) {
	return (
		<Text
			className={CLASS.muted}
			data-skip-in-text="true"
			style={styles.kicker}
		>
			<span style={{ color: tones[tone] }}>●</span>
			{"  "}
			{text}
		</Text>
	);
}

/**
 * The footer: what the product is (one line with a bit of personality, in
 * the brand's own name), why this email came, and where to get help.
 */
function Footer({ brand, reason }: { brand: EmailBrand; reason: string }) {
	return (
		<Section style={{ padding: "24px 12px 0" }}>
			<Text className={CLASS.muted} style={styles.footer}>
				<Link
					className={`${CLASS.muted} ${CLASS.plain}`}
					href={brand.webUrl}
					style={styles.footerLink}
				>
					{brand.name}
				</Link>{" "}
				runs game servers that nap when nobody plays and wake up when somebody
				joins.
			</Text>
			<Text className={CLASS.muted} style={styles.footer}>
				{reason}
				{brand.supportUrl ? (
					<>
						{" "}
						Stuck?{" "}
						<Link
							className={CLASS.muted}
							href={brand.supportUrl}
							style={styles.footerLink}
						>
							We can help
						</Link>
						.
					</>
				) : null}
			</Text>
		</Section>
	);
}

/**
 * Shell of every email: a white card on a light grey canvas (black on
 * black in dark mode) with the logo, a mono kicker, the heading and the
 * body, then a short centred footer under the card.
 */
export function EmailLayout({
	brand,
	children,
	heading,
	kicker,
	preview,
	reason,
	tone = "neutral",
}: EmailLayoutProps) {
	return (
		<Html dir="ltr" lang="en">
			<Head>
				<meta content="light dark" name="color-scheme" />
				<meta content="light dark" name="supported-color-schemes" />
				<meta
					content="telephone=no,date=no,address=no,email=no"
					name="format-detection"
				/>
				<link href={FONT_STYLESHEET_URL} rel="stylesheet" />
				{/* biome-ignore lint/security/noDangerouslySetInnerHtml: our own constant stylesheet; React would escape the CSS. */}
				<style dangerouslySetInnerHTML={{ __html: DARK_CSS }} />
			</Head>
			{/* A plain body: react-email's Body copies the background onto an
			    inner cell that the dark stylesheet could not reach. */}
			<body className={CLASS.canvas} style={styles.body}>
				<Preview>{preview}</Preview>
				<Section
					className={`${CLASS.canvas} ${CLASS.shell}`}
					style={{ ...styles.canvas, ...styles.shell }}
				>
					<Container style={styles.container}>
						<Section className={CLASS.card} style={styles.card}>
							<Logo brand={brand} />
							<Kicker text={kicker} tone={tone} />
							<Heading
								as="h1"
								className={CLASS.foreground}
								style={styles.heading}
							>
								{heading}
							</Heading>
							{children}
						</Section>
						<Footer
							brand={brand}
							reason={
								reason ??
								`You're getting this because you have an account with ${brand.name}.`
							}
						/>
					</Container>
				</Section>
			</body>
		</Html>
	);
}
