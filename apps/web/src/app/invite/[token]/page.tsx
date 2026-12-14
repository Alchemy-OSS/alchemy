import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NO_INDEX } from "@/lib/site";
import { InviteView } from "./invite-view";

export const metadata: Metadata = {
	robots: NO_INDEX,
	title: "Server invitation",
};

export default async function InvitePage({
	params,
}: {
	params: Promise<{ token: string }>;
}) {
	const { token } = await params;
	let decoded: string;
	try {
		decoded = decodeURIComponent(token);
	} catch {
		// A malformed escape such as %E0 is a broken link: show the 404 screen.
		notFound();
	}
	return <InviteView token={decoded} />;
}
