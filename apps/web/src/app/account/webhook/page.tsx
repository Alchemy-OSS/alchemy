import type { Metadata } from "next";

import { AccountWebhookView } from "@/components/account/account-webhook-view";

export const metadata: Metadata = { title: "Webhook" };

export default function AccountWebhookPage() {
	return <AccountWebhookView />;
}
