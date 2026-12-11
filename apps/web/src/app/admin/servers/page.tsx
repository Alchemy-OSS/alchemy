import type { Metadata } from "next";
import { Suspense } from "react";

import { OperatorTabBar } from "@/components/admin/operator-tab-bar";
import { AuthGuard } from "@/components/auth-guard";
import Loader from "@/components/loader";

import { ComplimentaryServerView } from "./complimentary-server-view";

export const metadata: Metadata = {
	robots: { follow: false, index: false },
	title: "Complimentary server",
};

export default function AdminServersPage() {
	return (
		<Suspense fallback={<Loader />}>
			<AuthGuard>
				<ComplimentaryServerView />
				<OperatorTabBar />
			</AuthGuard>
		</Suspense>
	);
}
