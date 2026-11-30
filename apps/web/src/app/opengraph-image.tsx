import { TAGLINE } from "@alchemy/shared/github";

import { ogCardResponse } from "@/components/seo/og-card";
import { BRAND } from "@/lib/branding";
import { rootOgCard } from "@/lib/seo/og";

export const alt = `${BRAND.name}: ${TAGLINE}`;
export const size = { height: 630, width: 1200 };
export const contentType = "image/png";

/** Pure-black social card (v5 H9), for every page without a card of its own. */
export default function OpengraphImage() {
	return ogCardResponse(rootOgCard());
}
