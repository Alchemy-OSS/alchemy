import type { MetadataRoute } from "next";

import { BRAND, brandIconType } from "@/lib/branding";

export default function manifest(): MetadataRoute.Manifest {
	const iconType = brandIconType(BRAND.faviconUrl);
	return {
		background_color: "#000000",
		description:
			"Game servers that deploy like Vercel: Minecraft, Counter-Strike 2 and Team Fortress 2.",
		display: "standalone",
		icons: [
			{
				sizes: "any",
				src: BRAND.faviconUrl,
				...(iconType ? { type: iconType } : {}),
			},
		],
		name: BRAND.name,
		short_name: BRAND.shortName,
		start_url: "/dashboard",
		theme_color: "#000000",
	};
}
