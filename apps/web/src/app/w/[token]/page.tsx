import { GAMES } from "@alchemy/shared/games";
import { PUBLIC_STATUS_CACHE_SECONDS } from "@alchemy/shared/public-status";
import { cn } from "@alchemy/ui/lib/utils";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CopyButton } from "@/components/copy-button";
import { GameIcon } from "@/components/game-icon";
import { AutoRefresh, WakeNow } from "@/components/public/public-actions";
import {
	fetchTurnstileSiteKey,
	fetchWakeLinkStatus,
	isTransitionalState,
	STATE_LABELS,
} from "@/lib/public-status";
import { wakePageText } from "@/lib/wake-link";

/** The state behind a private link: never cached. */
export const dynamic = "force-dynamic";

const REFRESH_MS = PUBLIC_STATUS_CACHE_SECONDS * 1000;

/** The address is the key: no search engine, no referrer. */
export const metadata: Metadata = {
	referrer: "no-referrer",
	robots: { follow: false, index: false },
	title: "Wake a server",
};

export default async function WakeLinkPage({
	params,
}: {
	params: Promise<{ token: string }>;
}) {
	const { token } = await params;
	const [result, siteKey] = await Promise.all([
		fetchWakeLinkStatus(token),
		fetchTurnstileSiteKey(),
	]);
	if (result.kind === "not_found") {
		notFound();
	}
	if (result.kind === "unavailable") {
		return (
			<div className="mx-auto w-full max-w-2xl px-4 py-16 sm:px-6">
				<h1 className="font-semibold text-2xl tracking-[-0.03em]">
					Server not loaded
				</h1>
				<p className="mt-2 text-muted-foreground text-sm">
					We couldn't load this server. Try again in a moment.
				</p>
			</div>
		);
	}
	const { status } = result;
	// Without a site key no check can be shown, so every wake would fail (#169).
	const wake = {
		...status.wake,
		available:
			status.wake.available && !(status.wake.requiresTurnstile && !siteKey),
	};
	const changing = isTransitionalState(status.state);
	return (
		<div className="mx-auto w-full max-w-2xl space-y-8 px-4 py-12 sm:px-6 sm:py-16">
			<AutoRefresh active={changing} intervalMs={REFRESH_MS} />
			<header>
				<h1 className="truncate font-semibold text-3xl tracking-[-0.03em]">
					{status.name}
				</h1>
				<p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted-foreground">
					<GameIcon className="size-5" gameId={status.gameId} />
					{GAMES[status.gameId].name}
				</p>
			</header>

			<section aria-live="polite" className="grid gap-3">
				<div className="flex items-center gap-2">
					<span
						aria-hidden
						className={cn(
							"size-1.5 rounded-full",
							status.state === "online"
								? "bg-success"
								: "bg-muted-foreground/50",
							changing && "animate-pulse"
						)}
					/>
					<span className="font-medium text-sm">
						{STATE_LABELS[status.state]}
					</span>
				</div>
				<p className="text-muted-foreground text-sm">
					{wakePageText({ state: status.state, wake })}
				</p>
				{wake.available ? (
					<WakeNow
						requiresTurnstile={wake.requiresTurnstile}
						siteKey={siteKey}
						target={{ token }}
					/>
				) : null}
			</section>

			{status.connectAddress ? (
				<section className="grid gap-1 rounded-xl bg-card p-4">
					<h2 className="text-[13px] text-muted-foreground">Address</h2>
					<div className="flex items-center gap-1">
						<code className="min-w-0 flex-1 truncate font-sans text-lg tabular-nums">
							{status.connectAddress}
						</code>
						<CopyButton label="Copy address" value={status.connectAddress} />
					</div>
				</section>
			) : null}
		</div>
	);
}
