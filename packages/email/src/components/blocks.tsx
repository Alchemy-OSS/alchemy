import { Button, Link, Section, Text } from "@react-email/components";
import type { ReactNode } from "react";

import { styles } from "./theme";

/** Body copy. */
export function Paragraph({ children }: { children: ReactNode }) {
	return <Text style={styles.paragraph}>{children}</Text>;
}

/** Secondary line: expiry, "ignore this if" notes, small print. */
export function Muted({ children }: { children: ReactNode }) {
	return <Text style={styles.muted}>{children}</Text>;
}

/** "Hi Sam," or "Hi," without a name. */
export function Greeting({ name }: { name?: string | null }) {
	const trimmed = name?.trim();
	return <Paragraph>{trimmed ? `Hi ${trimmed},` : "Hi,"}</Paragraph>;
}

/** The one main action of an email. */
export function ActionButton({
	children,
	href,
}: {
	children: ReactNode;
	href: string;
}) {
	return (
		<Section style={{ margin: "8px 0 24px" }}>
			<Button href={href} style={styles.button}>
				{children}
			</Button>
		</Section>
	);
}

/** The action's link written out, for clients that hide buttons. */
export function LinkFallback({ href }: { href: string }) {
	return (
		<Text style={styles.linkFallback}>
			Or paste this link into your browser:{" "}
			<Link href={href} style={styles.link}>
				{href}
			</Link>
		</Text>
	);
}

/** A button plus its written-out link: for links that carry a token. */
export function ActionWithFallback({
	children,
	href,
}: {
	children: ReactNode;
	href: string;
}) {
	return (
		<>
			<ActionButton href={href}>{children}</ActionButton>
			<LinkFallback href={href} />
		</>
	);
}

/** A one-time code, large and spaced, on a grey card. */
export function CodeBox({ code }: { code: string }) {
	return (
		<Section style={styles.codeBox}>
			<Text style={styles.code}>{code}</Text>
		</Section>
	);
}

export interface Detail {
	label: string;
	value: string;
}

/** Label and value rows on a grey card (device, time, amount). */
export function Details({ rows }: { rows: readonly Detail[] }) {
	return (
		<Section style={styles.details}>
			<table
				cellPadding={0}
				cellSpacing={0}
				className="email-details"
				role="presentation"
				style={{
					borderCollapse: "separate",
					borderSpacing: "0 6px",
					width: "100%",
				}}
			>
				<tbody>
					{rows.map((row) => (
						<tr key={row.label}>
							<td style={styles.detailLabel}>{row.label}</td>
							<td style={styles.detailValue}>{row.value}</td>
						</tr>
					))}
				</tbody>
			</table>
		</Section>
	);
}

/** An inline text link in body copy. */
export function TextLink({
	children,
	href,
}: {
	children: ReactNode;
	href: string;
}) {
	return (
		<Link href={href} style={styles.link}>
			{children}
		</Link>
	);
}
