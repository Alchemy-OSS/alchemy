"use client";

import type { AddonCatalogEntryDto } from "@alchemy/shared/addon-catalog";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import type { Route } from "next";
import Link from "next/link";

import type { CatalogResponse } from "@/lib/api";
import {
	type AddonEntryView,
	addonActionLabel,
	addonCatalogEntries,
	addonCreditsText,
	addonHref,
	addonPriceText,
	addonStateLabel,
	groupAddonsByCategory,
	visibleAddonEntries,
} from "@/lib/panel/addons-catalog";
import { useCatalog } from "@/lib/use-billing";

import { usePanel } from "../panel-context";

/** The catalog answer with the add-on catalog (optional, newer APIs). */
type CatalogWithAddons = CatalogResponse & {
	addonCatalog?: AddonCatalogEntryDto[];
};

function stateVariant(state: AddonEntryView["state"]): "outline" | "secondary" {
	return state === "on" || state === "included" ? "secondary" : "outline";
}

/** One entry: name, sentence, price a month and in credits, state, button. */
function AddonEntry({
	basePath,
	entry,
	state,
}: {
	basePath: string;
	entry: AddonCatalogEntryDto;
	state: AddonEntryView["state"];
}) {
	const price = addonPriceText(entry);
	const credits = addonCreditsText(entry);
	const href = addonHref(entry, basePath);
	const action = addonActionLabel(state);
	return (
		<li className="grid gap-3 rounded-md bg-muted/40 p-4">
			<div className="flex items-start justify-between gap-3">
				<div className="grid gap-1">
					<p className="font-medium text-sm">{entry.name}</p>
					<p className="text-muted-foreground text-sm">{entry.description}</p>
				</div>
				<Badge variant={stateVariant(state)}>{addonStateLabel(state)}</Badge>
			</div>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="grid gap-0.5 text-[13px] tabular-nums">
					{price ? <span>{price}</span> : null}
					{credits ? (
						<span className="text-muted-foreground">or {credits}</span>
					) : null}
					{state === "included" ? (
						<span className="text-muted-foreground">
							Comes with every server
						</span>
					) : null}
				</div>
				{action && href ? (
					<Button
						nativeButton={false}
						render={<Link href={href as Route} />}
						size="sm"
						variant={state === "off" ? "default" : "outline"}
					>
						{action}
					</Button>
				) : null}
			</div>
		</li>
	);
}

/**
 * Server → Add-ons: every released add-on of the catalog, grouped by
 * category, with its price and its state for this server (On, Off,
 * Included, Not available). Each button opens the add-on's own page or
 * the existing switch in Settings; nothing is bought on this page. When
 * nothing is left to list (a subscription-billed or complimentary server
 * where every entry is hidden), it says so instead of staying blank.
 */
export function AddonsTab() {
	const { basePath, can, server } = usePanel();
	const catalog = useCatalog();
	if (!catalog.data) {
		return (
			<div className="grid gap-4">
				<Skeleton className="h-24" />
				<Skeleton className="h-24" />
			</div>
		);
	}
	const views = visibleAddonEntries(
		addonCatalogEntries(catalog.data as CatalogWithAddons),
		server
	);
	const states = new Map(views.map((view) => [view.entry.id, view.state]));
	const groups = groupAddonsByCategory(views.map((view) => view.entry));
	// The same rule as the Plan section of Settings: no link to a missing part.
	const hasPlan = can("billing") && !server.adopted && !server.complimentary;
	return (
		<div className="grid gap-8">
			<div className="grid gap-1">
				<h2 className="font-medium text-sm">Add-ons</h2>
				<p className="text-muted-foreground text-sm">
					Extras for this server, grouped by what they do.
				</p>
			</div>
			{groups.length === 0 ? (
				<Empty className="rounded-md bg-muted/40">
					<EmptyHeader>
						<EmptyTitle>No add-ons for this server</EmptyTitle>
						<EmptyDescription>
							None of the extras can be added to this server with its current
							billing.
							{hasPlan ? (
								<>
									{" "}
									Extra memory and extra servers, when they are sold for its
									plan, are in{" "}
									<Link href={`${basePath}/settings#plan` as Route}>
										Settings, under Plan
									</Link>
									.
								</>
							) : null}
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			) : null}
			{groups.map((group) => (
				<section className="grid gap-3" key={group.category}>
					<h3 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
						{group.category}
					</h3>
					<ul className="grid gap-3 md:grid-cols-2">
						{group.entries.map((entry) => (
							<AddonEntry
								basePath={basePath}
								entry={entry}
								key={entry.id}
								state={states.get(entry.id) ?? "unavailable"}
							/>
						))}
					</ul>
				</section>
			))}
		</div>
	);
}
