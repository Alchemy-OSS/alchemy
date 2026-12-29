import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthGuard } from "@/components/auth-guard";
import Loader from "@/components/loader";
import { SignedOutRedirect } from "@/components/signed-out-redirect";
import { NO_INDEX } from "@/lib/site";
import { SuccessView } from "./success-view";

export const metadata: Metadata = {
	robots: NO_INDEX,
	title: "Setting up your server",
};

export default function SuccessPage() {
	return (
		<>
			<SignedOutRedirect />
			<Suspense fallback={<Loader />}>
				<AuthGuard>
					<SuccessView />
				</AuthGuard>
			</Suspense>
		</>
	);
}
