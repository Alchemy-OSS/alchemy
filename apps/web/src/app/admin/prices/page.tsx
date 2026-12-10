import type { Metadata } from "next";
import { Suspense } from "react";

import { OperatorTabBar } from "@/components/admin/operator-tab-bar";
import { PriceWatchView } from "@/components/admin/price-watch-view";
import { AuthGuard } from "@/components/auth-guard";
import Loader from "@/components/loader";

export const metadata: Metadata = {
	robots: { follow: false, index: false },
	title: "Prices",
};

export default function AdminPricesPage() {
	return (
		<Suspense fallback={<Loader />}>
			<AuthGuard>
				<PriceWatchView />
				<OperatorTabBar />
			</AuthGuard>
		</Suspense>
	);
}
