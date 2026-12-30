"use client";

import { Button } from "@alchemy/ui/components/button";
import { LifeBuoy } from "lucide-react";
import Link from "next/link";

import { routes } from "@/lib/routes";

/** v5 H8: from a failure screen to the support page (channels + troubleshooting). */
export function HelpLink() {
	return (
		<Button
			nativeButton={false}
			render={<Link href={routes.support} />}
			variant="ghost"
		>
			<LifeBuoy /> Get help
		</Button>
	);
}
