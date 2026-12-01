import {
	countryCodeFromEmoji,
	countryFlagDataUrl,
} from "@alchemy/shared/flags";
import type { LocationInfo } from "@alchemy/shared/plans";
import { cn } from "@alchemy/ui/lib/utils";
import { Fragment } from "react";

/**
 * The country flag of a region, drawn (Windows shows emoji flags as two
 * letters). Decorative: the city or country name always sits beside it.
 */
export function LocationFlag({
	location,
	className,
}: {
	location: Pick<LocationInfo, "flag">;
	className?: string;
}) {
	const code = countryCodeFromEmoji(location.flag);
	const src = code ? countryFlagDataUrl(code) : null;
	if (!src) {
		return null;
	}
	return (
		// biome-ignore lint/performance/noImgElement: a tiny inline SVG data URL, nothing for next/image to optimise
		<img
			alt=""
			aria-hidden
			className={cn("inline-block h-3.5 w-[21px] shrink-0", className)}
			height={14}
			src={src}
			width={21}
		/>
	);
}

/** Cities with their flags in a line of text ("🇩🇪 Falkenstein, 🇫🇮 Helsinki"). */
export function LocationList({
	locations,
}: {
	locations: readonly Pick<LocationInfo, "city" | "flag" | "id">[];
}) {
	return (
		<span>
			{locations.map((location, i) => (
				<Fragment key={location.id}>
					{i > 0 ? ", " : null}
					<span className="whitespace-nowrap">
						<LocationFlag className={INLINE_FLAG} location={location} />
						{location.city}
					</span>
				</Fragment>
			))}
		</span>
	);
}

/** Classes for a flag set inside a line of small text, before the city. */
export const INLINE_FLAG = "mr-1 align-[-3px]";

/** A city with its flag in front ("🇫🇮 Helsinki"). */
export function LocationName({
	location,
	className,
	flagClassName,
}: {
	location: Pick<LocationInfo, "city" | "flag">;
	className?: string;
	flagClassName?: string;
}) {
	return (
		<span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
			<LocationFlag className={flagClassName} location={location} />
			<span className="truncate">{location.city}</span>
		</span>
	);
}
