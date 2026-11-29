import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@alchemy/shared/brand";

/** The Alchemy slime on a small tile, as the popup and options headers show it. */
export function BrandMark() {
	return (
		<span className="logo">
			<svg
				aria-hidden="true"
				height="16"
				viewBox={BRAND_MARK_VIEWBOX}
				width="16"
			>
				<path d={BRAND_MARK_PATH} fill="currentColor" fillRule="evenodd" />
			</svg>
		</span>
	);
}
