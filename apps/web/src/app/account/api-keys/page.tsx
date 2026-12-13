import type { Metadata } from "next";

import { ApiKeysView } from "@/components/account/api-keys-view";
import { ConnectAgentCard } from "@/components/account/connect-agent-card";

export const metadata: Metadata = { title: "API keys" };

export default function ApiKeysPage() {
	return (
		<div className="grid grid-cols-1 gap-12">
			<ApiKeysView />
			<ConnectAgentCard />
		</div>
	);
}
