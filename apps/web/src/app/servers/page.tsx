import { permanentRedirect } from "next/navigation";

import { routes } from "@/lib/routes";

/** /servers has no index of its own; the dashboard lists servers. */
export default function ServersIndexPage() {
	permanentRedirect(routes.dashboard);
}
