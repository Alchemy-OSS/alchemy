import { TAGLINE } from "@alchemy/shared/github";
import type { MetadataRoute } from "next";

import { shortGameNamesSentence } from "@/lib/copy";

export default function manifest(): MetadataRoute.Manifest {
	return {
		background_color: "#000000",
		description: `${TAGLINE}: ${shortGameNamesSentence()} servers that sleep when nobody is playing.`,
		display: "standalone",
		icons: [
			{ sizes: "any", src: "/favicon.ico", type: "image/x-icon" },
			{ sizes: "192x192", src: "/icon-192.png", type: "image/png" },
			{ sizes: "512x512", src: "/icon-512.png", type: "image/png" },
		],
		name: "Alchemy",
		short_name: "Alchemy",
		start_url: "/dashboard",
		theme_color: "#000000",
	};
}
