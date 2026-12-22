import { type ReactNode, Suspense } from "react";

import { AuthGuard } from "@/components/auth-guard";
import Loader from "@/components/loader";
import { StaffGate } from "@/components/staff/staff-gate";

/** Every admin page asks how the admin signed in (#119). */
export default function AdminLayout({ children }: { children: ReactNode }) {
	return (
		<Suspense fallback={<Loader />}>
			<AuthGuard>
				<StaffGate>{children}</StaffGate>
			</AuthGuard>
		</Suspense>
	);
}
