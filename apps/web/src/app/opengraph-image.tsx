import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@alchemy/shared/brand";
import { GAME_LIST } from "@alchemy/shared/games";
import { TAGLINE } from "@alchemy/shared/github";
import { formatCents, SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";
import { ImageResponse } from "next/og";

import { BRAND } from "@/lib/branding";
import { loadLivePrices } from "@/lib/live-prices";

export const alt = `${BRAND.name}: ${TAGLINE}`;
export const size = { height: 630, width: 1200 };
export const contentType = "image/png";
/** The "from" price follows the live price book (see `@/lib/live-prices`). */
export const revalidate = 300;

/** Pure-black social card (v5 H9), shared by every public page. */
export default async function OpengraphImage() {
	await loadLivePrices();
	const from = Math.min(...SELLABLE_PLAN_LIST.map((p) => p.priceMonthlyCents));
	return new ImageResponse(
		<div
			style={{
				background: "#000",
				color: "#fff",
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
					color: "#a1a1a1",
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
						<path d={BRAND_MARK_PATH} fill="#fff" fillRule="evenodd" />
					</svg>
				)}
				<span style={{ color: "#fff" }}>{BRAND.name}</span>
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
				{TAGLINE}
			</div>
			<div style={{ color: "#a1a1a1", display: "flex", fontSize: 28 }}>
				{GAME_LIST.map((game) => game.shortName).join(" · ")} · from{" "}
				{formatCents(from)}/mo
			</div>
		</div>,
		size
	);
}
