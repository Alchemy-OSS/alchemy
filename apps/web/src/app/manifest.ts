import { DEFAULT_BRAND } from "@alchemy/shared/branding";
import { TAGLINE } from "@alchemy/shared/github";
import type { MetadataRoute } from "next";

import { BRAND, brandIconType } from "@/lib/branding";
import { shortGameNamesSentence } from "@/lib/copy";

export default function manifest(): MetadataRoute.Manifest {
	const iconType = brandIconType(BRAND.faviconUrl);
	// The PNG app icons show the Alchemy mark, so a brand favicon replaces them.
	const appIcons =
		BRAND.faviconUrl === DEFAULT_BRAND.faviconUrl
			? [
					{ sizes: "192x192", src: "/icon-192.png", type: "image/png" },
					{ sizes: "512x512", src: "/icon-512.png", type: "image/png" },
				]
			: [];
	return {
		background_color: "#000000",
		description: `${TAGLINE}: ${shortGameNamesSentence()} servers that sleep when nobody is playing.`,
		display: "standalone",
		icons: [
			{
				sizes: "any",
				src: BRAND.faviconUrl,
				...(iconType ? { type: iconType } : {}),
			},
			...appIcons,
		],
		name: BRAND.name,
		short_name: BRAND.shortName,
		start_url: "/dashboard",
		theme_color: "#000000",
	};
}
