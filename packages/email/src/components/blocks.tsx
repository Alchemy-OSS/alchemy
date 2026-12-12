/** @jsxImportSource react */
import { Button, Link, Section, Text } from "@react-email/components";
import type { ReactNode } from "react";

import { CLASS, styles } from "./theme";

/** Body copy. */
export function Paragraph({ children }: { children: ReactNode }) {
	return (
		<Text className={CLASS.body} style={styles.paragraph}>
			{children}
		</Text>
	);
}

/** Secondary line: expiry, "ignore this if" notes, small print. */
export function Muted({ children }: { children: ReactNode }) {
	return (
		<Text className={CLASS.muted} style={styles.muted}>
			{children}
		</Text>
	);
}

/** Bold inline text in the heading colour (server and plan names). */
export function Strong({ children }: { children: ReactNode }) {
	return (
		<strong className={CLASS.foreground} style={{ fontWeight: 600 }}>
			{children}
		</strong>
	);
}

/** "Hey Sam," or "Hey there," without a name. */
export function Greeting({ name }: { name?: string | null }) {
	const trimmed = name?.trim();
	return <Paragraph>{trimmed ? `Hey ${trimmed},` : "Hey there,"}</Paragraph>;
}

/** The one main action of an email. */
export function ActionButton({
	children,
	href,
	plain = false,
}: {
	children: ReactNode;
	href: string;
	/** Leave the address out of the plain text (it follows written out). */
	plain?: boolean;
}) {
	return (
		<Section style={{ margin: "8px 0 24px" }}>
			<Button
				className={plain ? `${CLASS.button} ${CLASS.plain}` : CLASS.button}
				href={href}
				style={styles.button}
			>
				{children}
			</Button>
		</Section>
	);
}

/**
 * The action's link written out in a box, for clients that hide buttons
 * and for people who would rather paste it themselves.
 */
export function LinkFallback({ href }: { href: string }) {
	return (
		<>
			<Text
				className={CLASS.muted}
				data-skip-in-text="true"
				style={styles.small}
			>
				Button not doing anything? Paste this into your browser:
			</Text>
			<Section className={CLASS.surface} style={styles.linkBox}>
				<Text style={styles.linkBoxText}>
					<Link className={CLASS.link} href={href} style={styles.link}>
						{href}
					</Link>
				</Text>
			</Section>
		</>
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
			<ActionButton href={href} plain>
				{children}
			</ActionButton>
			<LinkFallback href={href} />
		</>
	);
}

/** A one-time code, large and spaced, on a grey card. */
export function CodeBox({ code }: { code: string }) {
	return (
		<Section className={CLASS.surface} style={styles.codeBox}>
			<Text className={CLASS.code} style={styles.code}>
				{code}
			</Text>
		</Section>
	);
}

export interface Detail {
	label: string;
	value: string;
}

/** Label and value rows on a grey card (server, time, amount). */
export function Details({ rows }: { rows: readonly Detail[] }) {
	return (
		<Section className={CLASS.surface} style={styles.details}>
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
							<td className={CLASS.muted} style={styles.detailLabel}>
								{row.label}
							</td>
							<td className={CLASS.foreground} style={styles.detailValue}>
								{row.value}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</Section>
	);
}

/** A short list (server names, alert lines) on a grey card. */
export function ItemList({ items }: { items: readonly string[] }) {
	return (
		<Section className={CLASS.surface} style={styles.details}>
			{items.map((item, index) => (
				<Text
					className={`${CLASS.foreground} ${CLASS.item}`}
					// Items may repeat (two servers with one name).
					// biome-ignore lint/suspicious/noArrayIndexKey: a static list, never reordered
					key={`${index}-${item}`}
					style={{ ...styles.detailValue, margin: "4px 0" }}
				>
					{item}
				</Text>
			))}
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
		<Link className={CLASS.link} href={href} style={styles.link}>
			{children}
		</Link>
	);
}
