import {
	BRAND_MARK_ASLEEP_PATH,
	BRAND_MARK_PATH,
	BRAND_MARK_VIEWBOX,
} from "@alchemy/shared/brand";
import { cn } from "@alchemy/ui/lib/utils";

import { BRAND, brandLogoSources } from "@/lib/branding";

/**
 * The Alchemy mark: a slime with a bubble above it. Monochrome, uses
 * currentColor. `asleep` closes its eyes, for a server that is asleep.
 * A brand logo (NEXT_PUBLIC_BRAND_LOGO_URL) takes its place.
 */
export function LogoMark({
	asleep = false,
	className,
}: {
	asleep?: boolean;
	className?: string;
}) {
	const logo = brandLogoSources(BRAND);
	if (logo) {
		return <BrandLogoImages className={className} logo={logo} />;
	}
	return (
		<svg
			aria-hidden
			className={cn("size-5", className)}
			viewBox={BRAND_MARK_VIEWBOX}
			xmlns="http://www.w3.org/2000/svg"
		>
			<path
				d={asleep ? BRAND_MARK_ASLEEP_PATH : BRAND_MARK_PATH}
				fill="currentColor"
				fillRule="evenodd"
			/>
		</svg>
	);
}

export function Logo({ className }: { className?: string }) {
	return (
		<span
			className={cn(
				"flex items-center gap-2 font-semibold text-[15px] tracking-[-0.02em]",
				className
			)}
		>
			<LogoMark />
			<span>{BRAND.shortName}</span>
		</span>
	);
}

/** The brand's logo images: the dark one shows in dark mode. */
function BrandLogoImages({
	className,
	logo,
}: {
	className?: string;
	logo: { dark: string; light: string };
}) {
	if (logo.dark === logo.light) {
		return (
			// biome-ignore lint/performance/noImgElement: brand logos can be on any host, not a configured next/image host.
			<img
				alt=""
				aria-hidden
				className={cn("size-5 object-contain", className)}
				height={20}
				src={logo.light}
				width={20}
			/>
		);
	}
	return (
		<>
			{/* biome-ignore lint/performance/noImgElement: brand logos can be on any host, not a configured next/image host. */}
			<img
				alt=""
				aria-hidden
				className={cn("size-5 object-contain dark:hidden", className)}
				height={20}
				src={logo.light}
				width={20}
			/>
			{/* biome-ignore lint/performance/noImgElement: brand logos can be on any host, not a configured next/image host. */}
			<img
				alt=""
				aria-hidden
				className={cn("hidden size-5 object-contain dark:inline", className)}
				height={20}
				src={logo.dark}
				width={20}
			/>
		</>
	);
}
