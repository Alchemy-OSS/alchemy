import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SecurityPreview } from "./security-preview";

export const metadata: Metadata = {
	robots: { follow: false, index: false },
	title: "Security sections (dev preview)",
};

/**
 * Development only: the security sections that wait for their auth wiring,
 * with sample data and handlers that only wait, so they can be reviewed
 * without signing in. Production answers 404.
 */
export default function DevSecurityPreviewPage() {
	if (process.env.NODE_ENV === "production") {
		notFound();
	}
	return (
		<div className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6 md:py-14">
			<h1 className="font-semibold text-2xl tracking-tight">Account</h1>
			<p className="mt-2 text-muted-foreground text-sm">
				Preview of the security sections with sample data. Nothing here signs
				you in or changes an account.
			</p>
			<div className="mt-6 grid gap-12 md:mt-8">
				<SecurityPreview />
			</div>
		</div>
	);
}
