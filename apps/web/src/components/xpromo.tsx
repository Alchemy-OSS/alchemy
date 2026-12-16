"use client";

import type {
	AlchemyXpromoSurface,
	XpromoPromoDto,
} from "@alchemy/shared/xpromo";
import {
	Alert,
	AlertAction,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button, buttonVariants } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { cn } from "@alchemy/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Gamepad2, X } from "lucide-react";
import {
	type MouseEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useState,
} from "react";

import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import {
	bannerVisible,
	parseDismissed,
	withDismissed,
	XPROMO_DISMISSED_KEY,
	xpromoClick,
} from "@/lib/xpromo";

/** The API caches Renown's calendar for 10 minutes; so does the page. */
const XPROMO_STALE_MS = 10 * 60_000;

function useXpromo(surface: AlchemyXpromoSurface) {
	return useQuery({
		queryFn: () => api.xpromo.get(surface),
		queryKey: queryKeys.xpromo(surface),
		retry: false,
		staleTime: XPROMO_STALE_MS,
	});
}

/** Count the click; never blocks or fails the navigation. */
function trackClick(promo: XpromoPromoDto) {
	const input = xpromoClick(promo);
	if (input) {
		api.xpromo.click(input).catch(() => undefined);
	}
}

/**
 * A real link to Renown, UTM-tagged by the API. Renown is our own site, so it
 * opens in the same tab and Back returns here.
 */
function XpromoLink({
	children,
	className,
	promo,
}: {
	children: ReactNode;
	className: string;
	promo: XpromoPromoDto;
}) {
	const onClick = useCallback(() => trackClick(promo), [promo]);
	const onAuxClick = useCallback(
		(event: MouseEvent<HTMLAnchorElement>) => {
			// Middle click opens a tab.
			if (event.button === 1) {
				trackClick(promo);
			}
		},
		[promo]
	);
	return (
		<a
			className={className}
			href={promo.url}
			onAuxClick={onAuxClick}
			onClick={onClick}
		>
			{children}
		</a>
	);
}

/**
 * "Play MvM with progression on Renown": the TF2 card of the deploy wizard
 * and the server panel. Shows the tentpole copy while one is live, else
 * the evergreen copy; nothing while loading or when the API fails.
 */
export function XpromoCard({
	className,
	surface,
}: {
	className?: string;
	surface: Extract<
		AlchemyXpromoSurface,
		"alchemy-tf2-wizard" | "alchemy-tf2-panel"
	>;
}) {
	const { data } = useXpromo(surface);
	const promo = data?.promo;
	if (!promo) {
		return null;
	}
	return (
		<Card className={className} size="sm">
			<CardHeader>
				<CardTitle>{promo.headline}</CardTitle>
				<CardDescription>{promo.body}</CardDescription>
			</CardHeader>
			<CardContent>
				<XpromoLink
					className={buttonVariants({ size: "sm", variant: "outline" })}
					promo={promo}
				>
					{promo.cta}
				</XpromoLink>
			</CardContent>
		</Card>
	);
}

function readDismissed(): string[] {
	try {
		return parseDismissed(window.localStorage.getItem(XPROMO_DISMISSED_KEY));
	} catch {
		return [];
	}
}

function saveDismissed(list: readonly string[]) {
	try {
		window.localStorage.setItem(XPROMO_DISMISSED_KEY, JSON.stringify(list));
	} catch {
		// storage blocked or full: dismissed for this visit only
	}
}

/**
 * Dashboard banner during a Renown tentpole only (the API answers null
 * otherwise). Dismissed per campaign in localStorage, so the next
 * tentpole shows again.
 */
export function XpromoBanner({ className }: { className?: string }) {
	const { data } = useXpromo("alchemy-dashboard-banner");
	// Null until storage was read after mount (no flash of a dismissed banner).
	const [dismissed, setDismissed] = useState<string[] | null>(null);
	useEffect(() => {
		setDismissed(readDismissed());
	}, []);
	const promo = data?.promo;
	const campaign = promo?.campaign;
	const dismiss = useCallback(() => {
		if (!campaign) {
			return;
		}
		const next = withDismissed(readDismissed(), campaign);
		saveDismissed(next);
		setDismissed(next);
	}, [campaign]);
	if (!(dismissed && bannerVisible(promo, dismissed))) {
		return null;
	}
	return (
		<Alert className={className} role="status">
			<Gamepad2 aria-hidden />
			<AlertTitle>{promo.headline}</AlertTitle>
			<AlertDescription className="flex flex-wrap items-center gap-2">
				<span>{promo.body}</span>
				<XpromoLink
					className={cn(
						buttonVariants({ size: "xs", variant: "outline" }),
						"no-underline!"
					)}
					promo={promo}
				>
					{promo.cta}
				</XpromoLink>
			</AlertDescription>
			<AlertAction>
				<Button
					aria-label="Dismiss"
					onClick={dismiss}
					size="icon-xs"
					type="button"
					variant="ghost"
				>
					<X />
				</Button>
			</AlertAction>
		</Alert>
	);
}
