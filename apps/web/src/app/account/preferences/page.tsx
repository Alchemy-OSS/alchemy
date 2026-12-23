import type { Metadata } from "next";

import { TimeZoneCard } from "@/components/account/time-zone-card";

export const metadata: Metadata = { title: "Preferences" };

/** Account → Preferences: how the account likes things shown. */
export default function PreferencesPage() {
	return <TimeZoneCard />;
}
