import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@alchemy/shared/brand";
import { ImageResponse } from "next/og";

import { BRAND } from "@/lib/branding";
import { SITE_NAME } from "@/lib/seo/metadata";
import { OG_SIZE, type OgCardModel } from "@/lib/seo/og";

/**
 * The share card layout of the root `opengraph-image.tsx`: the slime mark and
 * the name on top, one large line in the middle, a muted line at the bottom.
 * Game and pricing cards use the same layout with their own text and colours.
 */
export function ogCardResponse(card: OgCardModel): ImageResponse {
	const { colors } = card;
	// A themed card gets a bar in the game's accent colour; the plain one stays plain.
	const bar =
		colors.accent === colors.foreground
			? {}
			: { borderTop: `12px solid ${colors.accent}` };
	return new ImageResponse(
		<div
			style={{
				background: colors.background,
				...bar,
				color: colors.foreground,
				display: "flex",
				flexDirection: "column",
				height: "100%",
				justifyContent: "space-between",
				padding: 80,
				width: "100%",
			}}
		>
			<div
				style={{
					alignItems: "center",
					display: "flex",
					fontSize: 28,
					gap: 16,
				}}
			>
				{/* The mark is the built-in logo; a brand with its own logo drops it. */}
				{BRAND.logoUrl || BRAND.logoDarkUrl ? null : (
					<svg
						aria-hidden="true"
						height={40}
						viewBox={BRAND_MARK_VIEWBOX}
						width={40}
					>
						<path
							d={BRAND_MARK_PATH}
							fill={colors.foreground}
							fillRule="evenodd"
						/>
					</svg>
				)}
				<span>{SITE_NAME}</span>
			</div>
			<div
				style={{
					display: "flex",
					fontSize: 76,
					fontWeight: 600,
					letterSpacing: -3,
					lineHeight: 1.05,
				}}
			>
				{card.title}
			</div>
			<div style={{ color: colors.muted, display: "flex", fontSize: 28 }}>
				{card.footer}
			</div>
		</div>,
		OG_SIZE
	);
}
