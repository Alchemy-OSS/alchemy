import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PrioritySupportCard } from "@/components/account/priority-support-card";
import { PRIORITY_SUPPORT_RELEASED } from "@/lib/priority-support";

export const metadata: Metadata = { title: "Account add-ons" };

/**
 * Add-ons of the whole account (add-ons wave): priority support, its only
 * entry. Not found until priority support is released.
 */
export default function AccountAddonsPage() {
	if (!PRIORITY_SUPPORT_RELEASED) {
		notFound();
	}
	return <PrioritySupportCard />;
}
