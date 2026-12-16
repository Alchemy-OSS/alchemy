"use client";

import { SecuritySections } from "@/components/account/security-sections";

const SAMPLE_DELAY_MS = 600;
const wait = () =>
	new Promise<void>((resolve) => setTimeout(resolve, SAMPLE_DELAY_MS));

const PASSKEYS = [
	{
		backedUp: true,
		createdAt: "2026-11-02T09:14:00Z",
		id: "pk_1",
		name: "MacBook Pro",
	},
	{
		backedUp: false,
		createdAt: "2026-12-01T18:40:00Z",
		id: "pk_2",
		name: "YubiKey 5C",
	},
];

/** Sample data and handlers that only wait: nothing is sent anywhere. */
export function SecurityPreview() {
	return (
		<SecuritySections
			email={{
				currentEmail: "success@simulator.amazonses.com",
				emailVerified: true,
				onChangeEmail: wait,
			}}
			passkeys={{
				hasPassword: true,
				onAdd: wait,
				onDelete: wait,
				onRename: wait,
				passkeys: PASSKEYS,
				supported: true,
			}}
			password={{ onChangePassword: wait }}
		/>
	);
}
