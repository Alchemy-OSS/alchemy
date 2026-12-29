import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthGuard } from "@/components/auth-guard";
import Loader from "@/components/loader";
import { SignedOutRedirect } from "@/components/signed-out-redirect";
import { NO_INDEX } from "@/lib/site";
import { DeployWizard } from "./deploy-wizard";

export const metadata: Metadata = {
	robots: NO_INDEX,
	title: "Deploy a server",
};

export default function DeployPage() {
	return (
		<>
			<SignedOutRedirect />
			<Suspense fallback={<Loader />}>
				<AuthGuard>
					<DeployWizard />
				</AuthGuard>
			</Suspense>
		</>
	);
}
