"use client";

import type { LocationInfo } from "@alchemy/shared/plans";

import { useIsSample } from "@/components/skullet";
import { useRegionPing } from "@/lib/use-region-ping";

/**
 * #83: " · 40 ms" after a server's region, this browser's delay to it;
 * nothing while it is unknown or its measurement failed, and nothing for
 * the loading skeleton's sample servers.
 */
export function ServerPing({
	className,
	location,
}: {
	className?: string;
	location: Pick<LocationInfo, "city" | "pingUrl">;
}) {
	const isSample = useIsSample();
	const ms = useRegionPing(isSample ? undefined : location);
	if (ms === undefined) {
		return null;
	}
	return (
		<span
			className={className}
			title={`Delay from your browser to ${location.city}`}
		>
			{` · ${ms} ms`}
		</span>
	);
}
