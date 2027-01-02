"use client";

import type { SourceCatalogItem } from "@alchemy/shared/source-mod-catalog";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Input } from "@alchemy/ui/components/input";
import {
	BAR,
	CHIP_MARK,
	SlideChip,
	SlideFrame,
	SlideMark,
} from "@alchemy/ui/components/tab-slide";
import { useTabSlide } from "@alchemy/ui/hooks/use-tab-slide";
import { cn } from "@alchemy/ui/lib/utils";
import { ExternalLink, Loader2, Search, Trash2 } from "lucide-react";
import { type ChangeEvent, useCallback, useMemo } from "react";

import { formatBytes } from "@/lib/panel/format";
import {
	CATALOG_FILTER_LABELS,
	CATALOG_FILTERS,
	type CatalogFilter,
	catalogAction,
	catalogActionLabel,
	catalogFilters,
	filterCatalog,
	joinNames,
	neededBy,
	requiresLabel,
} from "@/lib/panel/source-catalog";
import { CATALOG_KIND_LABELS } from "@/lib/panel/source-mods";
import { anyText, oneOf } from "@/lib/url-param";
import { useUrlParam } from "@/lib/use-url-param";

import type { useSourceModActions } from "./use-source-mod-actions";

type Actions = ReturnType<typeof useSourceModActions>;

const readQuery = anyText("");
const readFilter = oneOf<CatalogFilter>(CATALOG_FILTERS, "all");

function CatalogRow({
	actions,
	catalog,
	item,
}: {
	actions: Actions;
	catalog: readonly SourceCatalogItem[];
	item: SourceCatalogItem;
}) {
	const install = useCallback(
		() => actions.installCatalog.mutate(item),
		[actions.installCatalog, item]
	);
	const remove = useCallback(
		() => actions.removeCatalog.mutate(item),
		[actions.removeCatalog, item]
	);
	const installing =
		actions.installCatalog.isPending &&
		actions.installCatalog.variables?.id === item.id;
	const busy =
		actions.installCatalog.isPending || actions.removeCatalog.isPending;
	const action = catalogAction(item);
	const needs = requiresLabel(item, catalog);
	const users = item.installedVersion === null ? [] : neededBy(item, catalog);
	return (
		<li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
			<div className="min-w-0 flex-1">
				<p className="flex flex-wrap items-center gap-2 font-medium text-sm">
					<span>{item.name}</span>
					<Badge variant="outline">{CATALOG_KIND_LABELS[item.kind]}</Badge>
					{item.installedVersion === null ? null : (
						<Badge variant="secondary">Installed {item.installedVersion}</Badge>
					)}
				</p>
				<p className="text-muted-foreground text-sm">{item.description}</p>
				{needs ? <p className="text-sm">{needs}</p> : null}
				<p className="text-muted-foreground text-xs tabular-nums">
					Version {item.version} · {formatBytes(item.sizeBytes)}
					{item.licence ? ` · ${item.licence}` : ""} ·{" "}
					<a
						className="inline-flex items-center gap-1 underline-offset-2 hover:text-foreground hover:underline"
						href={item.homepage}
						rel="noopener noreferrer"
						target="_blank"
					>
						Project page <ExternalLink className="size-3" />
					</a>
				</p>
				{users.length > 0 ? (
					<p className="text-muted-foreground text-xs">
						{joinNames(users)} {users.length === 1 ? "needs" : "need"} it, so
						remove {users.length === 1 ? "that" : "those"} first.
					</p>
				) : null}
			</div>
			<div className="flex shrink-0 items-center gap-1">
				<Button
					disabled={busy}
					onClick={install}
					size="sm"
					variant={action === "reinstall" ? "ghost" : "outline"}
				>
					{installing ? <Loader2 className="animate-spin" /> : null}
					{catalogActionLabel(item)}
				</Button>
				{item.installedVersion === null ? null : (
					<Button
						aria-label={`Remove ${item.name}`}
						disabled={busy || users.length > 0}
						onClick={remove}
						size="icon-sm"
						variant="ghost"
					>
						<Trash2 />
					</Button>
				)}
			</div>
		</li>
	);
}

/**
 * The pinned one-click list of the Source games, with a search box and kind
 * chips that live in the address (Back and a reload keep them).
 */
export function SourceCatalogCard({
	actions,
	catalog,
}: {
	actions: Actions;
	catalog: SourceCatalogItem[];
}) {
	const [query, setQuery] = useUrlParam("catalog-search", readQuery, "");
	const [picked, setFilter] = useUrlParam<CatalogFilter>(
		"catalog-kind",
		readFilter,
		"all"
	);
	const filters = useMemo(() => catalogFilters(catalog), [catalog]);
	const filter = filters.includes(picked) ? picked : "all";
	const matching = useMemo(
		() => filterCatalog(catalog, query, "all"),
		[catalog, query]
	);
	const slide = useTabSlide({ onTab: setFilter, tab: filter });
	const ofKind = (kind: CatalogFilter) =>
		kind === "all" ? matching : matching.filter((item) => item.kind === kind);
	const onQuery = useCallback(
		(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
		[setQuery]
	);
	const showAll = useCallback(() => {
		setQuery("");
		setFilter("all");
	}, [setFilter, setQuery]);

	if (catalog.length === 0) {
		return null;
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					One-click installs
					<span className="ml-2 font-normal text-muted-foreground text-sm tabular-nums">
						{catalog.length}
					</span>
				</CardTitle>
				<CardDescription>
					Each entry is a fixed release from its authors on GitHub, checked
					against that release before it is put in place. Alchemy does not make
					or support them. An update keeps the settings you changed.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid grid-cols-1 gap-3 py-4">
				<div className="flex flex-col gap-2 md:flex-row md:items-center">
					<div className="relative md:w-64 md:shrink-0">
						<Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
						<Input
							aria-label="Search one-click installs"
							className="pl-8"
							maxLength={64}
							onChange={onQuery}
							placeholder="Search plugins"
							type="search"
							value={query}
						/>
					</div>
					{/* One row: on a phone it scrolls sideways instead of wrapping. */}
					<fieldset className="min-w-0 border-0">
						<legend className="sr-only">Filter by kind</legend>
						<div
							className={cn(
								BAR,
								"flex gap-1 overflow-x-auto [scrollbar-width:none] md:flex-wrap"
							)}
						>
							{filters.map((option) => (
								<SlideChip
									active={filter === option}
									key={option}
									onSelect={slide.to}
									tab={option}
								>
									{CATALOG_FILTER_LABELS[option]}
									<span className="text-muted-foreground tabular-nums">
										{ofKind(option).length}
									</span>
								</SlideChip>
							))}
							<SlideMark className={CHIP_MARK} ref={slide.mark} />
						</div>
					</fieldset>
				</div>
				<SlideFrame gutter="card" ref={slide.frame}>
					{filters.filter(slide.shows).map((kind) => (
						<div data-pane={kind} key={kind}>
							{ofKind(kind).length === 0 ? (
								<div className="flex flex-col items-center gap-3 py-6 text-center">
									<p className="text-muted-foreground text-sm">
										Nothing in the list matches.
									</p>
									<Button onClick={showAll} size="sm" variant="secondary">
										Show everything
									</Button>
								</div>
							) : (
								<ul className="divide-y divide-background">
									{ofKind(kind).map((item) => (
										<CatalogRow
											actions={actions}
											catalog={catalog}
											item={item}
											key={item.id}
										/>
									))}
								</ul>
							)}
						</div>
					))}
				</SlideFrame>
			</CardContent>
		</Card>
	);
}
