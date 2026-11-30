import type { Metadata } from "next";
import { Suspense } from "react";

import Loader from "@/components/loader";
import { NO_INDEX } from "@/lib/site";
import { SignUpView } from "./signup-view";

export const metadata: Metadata = {
	robots: NO_INDEX,
	title: "Create your account",
};

export default function SignUpPage() {
	return (
		<Suspense fallback={<Loader />}>
			<SignUpView />
		</Suspense>
	);
}
