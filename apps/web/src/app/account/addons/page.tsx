import type { Metadata } from "next";

import { PrioritySupportCard } from "@/components/account/priority-support-card";

export const metadata: Metadata = { title: "Account add-ons" };

/** Add-ons of the whole account (add-ons wave): priority support. */
export default function AccountAddonsPage() {
	return <PrioritySupportCard />;
}
