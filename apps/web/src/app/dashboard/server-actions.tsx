"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import { hasPermission, serverAccess } from "@alchemy/shared/permissions";
import { Button, buttonVariants } from "@alchemy/ui/components/button";
import { CreditCard, Loader2 } from "lucide-react";
import Link from "next/link";
import { useCallback } from "react";

import { RemoveGoneServer } from "@/components/remove-gone-server";
import { ServerPowerActions } from "@/components/server-power-actions";
import { routes } from "@/lib/routes";
import { awaitsPayment } from "@/lib/server-status";
import { useCompleteCheckout } from "@/lib/use-checkout";

function CompletePaymentButton({ server }: { server: GameServerDto }) {
	const checkout = useCompleteCheckout(server.id);
	const onClick = useCallback(
		(event: React.MouseEvent) => {
			event.preventDefault();
			event.stopPropagation();
			checkout.mutate();
		},
		[checkout]
	);
	return (
		<Button disabled={checkout.isPending} onClick={onClick} size="sm">
			{checkout.isPending ? (
				<Loader2 className="animate-spin" />
			) : (
				<CreditCard />
			)}
			Complete payment
		</Button>
	);
}

/**
 * What a row or card offers: removing a server whose machine is gone, the
 * payment it waits for, else start and stop.
 */
export function ServerActionsOrLink({ server }: { server: GameServerDto }) {
	if (server.machineGone) {
		return server.status !== "deleting" &&
			hasPermission(serverAccess(server), "delete") ? (
			<RemoveGoneServer name={server.name} serverId={server.id} />
		) : null;
	}
	if (awaitsPayment(server)) {
		if (!hasPermission(serverAccess(server), "billing")) {
			return null;
		}
		return (
			<div className="flex items-center gap-1.5">
				{server.status === "pending_payment" ? (
					<Link
						className={buttonVariants({ size: "sm", variant: "ghost" })}
						href={routes.success(server.id)}
					>
						Check status
					</Link>
				) : null}
				<CompletePaymentButton server={server} />
			</div>
		);
	}
	return <ServerPowerActions server={server} />;
}
