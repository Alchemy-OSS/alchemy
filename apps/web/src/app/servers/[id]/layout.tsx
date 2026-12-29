import type { Metadata } from "next";
import type { ReactNode } from "react";

import { EarlyRequests } from "@/components/early-requests";
import { ServerPanelShell } from "@/components/panel/server-panel-shell";
import { NO_INDEX } from "@/lib/site";

export const metadata: Metadata = {
	robots: NO_INDEX,
	title: "Server panel",
};

/**
 * No session check here, on the server or in a client guard: it cost a round
 * trip to the API before the panel could ask for anything. The shell's own
 * server request is the check. The API answers 401 without a session, and the
 * shell then sends the visitor to `/login?next=<url>`. The page holds no data
 * until that request succeeds.
 */
export default async function ServerPanelLayout({
	children,
	params,
}: {
	children: ReactNode;
	params: Promise<{ id: string }>;
}) {
	const { id } = await params;
	return (
		<>
			<EarlyRequests />
			<ServerPanelShell id={id}>{children}</ServerPanelShell>
		</>
	);
}
