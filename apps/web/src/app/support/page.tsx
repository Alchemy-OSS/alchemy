import type { Metadata } from "next";

import { SiteFooter } from "@/components/site-footer";
import { SupportView } from "@/components/support-view";
import { pageMetadata } from "@/lib/seo/metadata";
import { SUPPORT_SEO } from "@/lib/seo/pages";

export const metadata: Metadata = pageMetadata(SUPPORT_SEO);

export default function SupportPage() {
	return (
		<>
			<SupportView />
			<SiteFooter />
		</>
	);
}
