import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthGuard } from "@/components/auth-guard";
import { EarlyRequests } from "@/components/early-requests";
import Loader from "@/components/loader";
import { SignedOutRedirect } from "@/components/signed-out-redirect";
import { NO_INDEX } from "@/lib/site";
import { DashboardView } from "./dashboard-view";

export const metadata: Metadata = {
	robots: NO_INDEX,
	title: "Servers",
};

export default function DashboardPage() {
	return (
		<>
			<SignedOutRedirect />
			<EarlyRequests />
			<Suspense fallback={<Loader />}>
				<AuthGuard>
					<DashboardView />
				</AuthGuard>
			</Suspense>
		</>
	);
}
