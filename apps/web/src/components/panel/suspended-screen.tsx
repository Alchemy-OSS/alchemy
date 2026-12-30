"use client";

import { Button } from "@alchemy/ui/components/button";
import { CreditCard } from "lucide-react";
import Link from "next/link";

import { SUSPENDED_ADVICE, suspendedKind } from "@/lib/panel/suspended-view";
import { routes } from "@/lib/routes";

import { CompletePaymentButton } from "./complete-payment-button";
import { HelpLink } from "./help-link";
import { usePanel } from "./panel-context";
import { ScreenFrame } from "./screen-frame";

/** Full-page notice of a locked server, with the way out for this caller (#166). */
export function SuspendedScreen() {
	const { server, can } = usePanel();
	const kind = suspendedKind(server, can("billing"));
	return (
		<ScreenFrame
			actions={
				<>
					<Button
						nativeButton={false}
						render={<Link href={routes.dashboard} />}
						variant="outline"
					>
						Back to your servers
					</Button>
					{kind === "pay" ? <CompletePaymentButton /> : null}
					<HelpLink />
				</>
			}
			icon={<CreditCard className="size-6" />}
			title="Server suspended"
			tone="danger"
		>
			<p>
				This server was put to sleep and locked. Its files are still there.{" "}
				{SUSPENDED_ADVICE[kind]}
			</p>
		</ScreenFrame>
	);
}
