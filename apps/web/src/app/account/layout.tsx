import type { Metadata } from "next";
import { type ReactNode, Suspense } from "react";

import { AccountNav } from "@/components/account/account-nav";
import { AuthGuard } from "@/components/auth-guard";
import Loader from "@/components/loader";
import { SignedOutRedirect } from "@/components/signed-out-redirect";

export const metadata: Metadata = {
	robots: { follow: false, index: false },
	title: "Account",
};

export default function AccountLayout({ children }: { children: ReactNode }) {
	return (
		<>
			<SignedOutRedirect />
			<Suspense fallback={<Loader />}>
				<AuthGuard>
					{/* One narrow column in the middle, as in Kinde's settings. From md up
					    the app sidebar lists the sections; phones keep the tabs. */}
					<div className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6 md:py-14">
						<h1 className="font-semibold text-2xl tracking-tight">Account</h1>
						<AccountNav />
						<div className="mt-6 md:mt-8">{children}</div>
					</div>
				</AuthGuard>
			</Suspense>
		</>
	);
}
