import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthGuard } from "@/components/auth-guard";
import { EarlyView } from "@/components/early-view/early-view";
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
			<EarlyView page="dashboard">
				<Suspense fallback={<Loader />}>
					<AuthGuard>
						<DashboardView />
					</AuthGuard>
				</Suspense>
			</EarlyView>
		</>
	);
}
