import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@alchemy/shared/brand";
import { GAME_LIST } from "@alchemy/shared/games";
import { TAGLINE } from "@alchemy/shared/github";
import { formatCents, SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";
import { ImageResponse } from "next/og";

export const alt = `Alchemy: ${TAGLINE}`;
export const size = { height: 630, width: 1200 };
export const contentType = "image/png";

/** Pure-black social card (v5 H9), shared by every public page. */
export default function OpengraphImage() {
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
				<svg
					aria-hidden="true"
					height={40}
					viewBox={BRAND_MARK_VIEWBOX}
					width={40}
				>
					<path d={BRAND_MARK_PATH} fill="#fff" fillRule="evenodd" />
				</svg>
				<span style={{ color: "#fff" }}>Alchemy</span>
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
