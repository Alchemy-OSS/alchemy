import { permanentRedirect } from "next/navigation";

import { routes } from "@/lib/routes";

export default function LegalIndexPage() {
	permanentRedirect(routes.legal("terms"));
}
