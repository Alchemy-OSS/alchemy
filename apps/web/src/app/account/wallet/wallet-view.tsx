"use client";

import type { WalletChargeDto, WalletDto } from "@alchemy/shared/credits";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { cn } from "@alchemy/ui/lib/utils";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { SkeletonOf } from "@/components/skullet";
import { routes } from "@/lib/routes";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { AddCreditsButton } from "./add-credits";
import { AutoTopUpCard } from "./auto-top-up-card";
import { useWallet, useWalletCharges } from "./wallet-api";
import {
	chargeAmountText,
	chargeKindText,
	walletDetails,
	walletSummary,
} from "./wallet-text";

/** Shape of the loading skeleton. */
const SAMPLE_WALLET: WalletDto = {
	aiHoldCredits: 10,
	balanceCredits: 1000,
	billingEnabled: true,
	heldCredits: 0,
	owedCredits: 0,
	pendingCredits: 0,
	refreshedAt: null,
	spendableCredits: 1000,
	state: "ok",
};

const SAMPLE_CHARGES: WalletChargeDto[] = [1, 2, 3].map((n) => ({
	at: "2026-12-01T00:00:00.000Z",
	credits: 10,
	id: `sample-${n}`,
	kind: "ai",
	label: "Ask Alchemy",
	pending: false,
	serverId: null,
}));

function BalanceCard() {
	const wallet = useWallet();
	return (
		<Card>
			<CardHeader>
				<CardTitle>Balance</CardTitle>
				<CardDescription>
					Credits pay for Ask Alchemy and for add-ons you choose to pay with
					credits.
				</CardDescription>
				<CardAction>
					<AddCreditsButton />
				</CardAction>
			</CardHeader>
			<CardContent className="grid gap-1 text-sm">
				<SkeletonOf
					data={wallet.data}
					error={
						wallet.isError ? (
							<p className="text-muted-foreground">
								Your credits could not be loaded. Try again later.
							</p>
						) : undefined
					}
					id="account-wallet"
					label="Loading your credits"
					sample={SAMPLE_WALLET}
				>
					{(value) => {
						const summary = walletSummary(value);
						return (
							<>
								<p
									className={cn(
										"font-semibold text-2xl tracking-tight",
										summary.tone === "warn" && "text-destructive"
									)}
								>
									{summary.headline}
								</p>
								{summary.note ? (
									<p className="text-muted-foreground">{summary.note}</p>
								) : null}
								{walletDetails(value).map((line) => (
									<p className="text-muted-foreground" key={line}>
										{line}
									</p>
								))}
							</>
						);
					}}
				</SkeletonOf>
			</CardContent>
		</Card>
	);
}

function ChargeRow({ charge }: { charge: WalletChargeDto }) {
	const formatDateTime = useFormatDateTime();
	return (
		<li className="flex items-start justify-between gap-4 py-3">
			<div className="grid min-w-0 gap-0.5">
				<p className="truncate font-medium">
					{charge.label || chargeKindText(charge.kind)}
				</p>
				<p className="text-[13px] text-muted-foreground">
					{formatDateTime(charge.at)}
					{charge.pending ? " · Not counted yet" : null}
					{charge.serverId ? (
						<>
							{" · "}
							<Link
								className="underline underline-offset-2 hover:text-foreground"
								href={routes.server(charge.serverId)}
							>
								Open server
							</Link>
						</>
					) : null}
				</p>
			</div>
			<p className="shrink-0 tabular-nums">{chargeAmountText(charge)}</p>
		</li>
	);
}

function ChargesCard() {
	const charges = useWalletCharges();
	return (
		<Card>
			<CardHeader>
				<CardTitle>Recent charges</CardTitle>
				<CardDescription>Your latest charges, newest first.</CardDescription>
			</CardHeader>
			<CardContent className="text-sm">
				<SkeletonOf
					data={charges.data?.charges}
					error={
						charges.isError ? (
							<p className="text-muted-foreground">
								Your charges could not be loaded. Try again later.
							</p>
						) : undefined
					}
					id="account-wallet-charges"
					label="Loading your charges"
					sample={SAMPLE_CHARGES}
				>
					{(list) =>
						list.length === 0 ? (
							<p className="text-muted-foreground">No charges yet.</p>
						) : (
							<ul className="divide-y">
								{list.map((charge) => (
									<ChargeRow charge={charge} key={charge.id} />
								))}
							</ul>
						)
					}
				</SkeletonOf>
			</CardContent>
		</Card>
	);
}

/** Account > Credits: the balance, adding credits and the latest charges. */
export function WalletView() {
	// Set by the checkout's return address (`apps/server/src/credits/wiring.ts`).
	const paid = useSearchParams().get("credits") === "added";
	return (
		<div className="grid gap-6">
			{paid ? (
				<p className="text-sm" role="status">
					Thank you. New credits show in your balance within a few minutes of
					the payment.
				</p>
			) : null}
			<BalanceCard />
			<AutoTopUpCard />
			<ChargesCard />
		</div>
	);
}
