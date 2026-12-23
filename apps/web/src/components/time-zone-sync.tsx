"use client";

import { useEffect } from "react";

import { useAccount } from "@/lib/use-billing";
import { useSessionLikely } from "@/lib/use-session-likely";
import { saveTimeZoneChoice } from "@/lib/viewer-time-zone";

/**
 * Brings the time zone picked in the account to this browser, so a choice
 * made on one device counts on the others.
 */
export function TimeZoneSync() {
	const account = useAccount(useSessionLikely());
	const choice = account.data?.timeZone;
	useEffect(() => {
		// Absent from an older API: this browser stays as it is.
		if (choice !== undefined) {
			saveTimeZoneChoice(choice);
		}
	}, [choice]);
	return null;
}
