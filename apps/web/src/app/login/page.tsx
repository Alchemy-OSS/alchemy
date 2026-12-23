import type { Metadata } from "next";

import { NO_INDEX } from "@/lib/site";
import { LoginView } from "./login-view";

export const metadata: Metadata = {
	robots: NO_INDEX,
	title: "Sign in",
};

export default function LoginPage() {
	return <LoginView />;
}
