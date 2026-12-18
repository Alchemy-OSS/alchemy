"use client";

import { matchesQuery } from "@alchemy/shared/word-search";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { cn } from "@alchemy/ui/lib/utils";
import { useCallback, useMemo } from "react";

import { GameSearchField, NoGameMatch } from "@/components/game-search-field";
import {
	DEFAULT_TABLE_SIZE,
	planSizeSlug,
	readTableSize,
} from "@/lib/marketing-choices";
import { anyText } from "@/lib/url-param";
import { useUrlParam } from "@/lib/use-url-param";

export interface ComparePlan {
	id: string;
	name: string;
}

export interface CompareRow {
	/** One cell per plan, in the same order as `plans`. */
	cells: React.ReactNode[];
	key: string;
	label: React.ReactNode;
	/** Plain-number rows line their digits up. */
	numeric?: boolean;
	/**
	 * Lower-case words of a game row (lib/game-search.ts). Rows that have
	 * them sit behind the table's game search; the others always show.
	 */
	search?: string;
}

/** The game search text, kept in the address so Back and reload keep it. */
const readQuery = anyText("");

const TOGGLE =
	"h-9 rounded-full px-3.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";
const TOGGLE_ON = "bg-foreground text-background";
const TOGGLE_OFF =
	"text-muted-foreground hover:bg-subtle hover:text-foreground";

/**
 * Every plan side by side. From `md` up all plan columns share the width and
 * long text wraps, so the table never scrolls sideways. Below `md` it shows
 * the labels and one plan at a time, picked with the toggles above it; the
 * pick lives in the address (`?table-size=large`) for reload and Back.
 * Game rows sit behind a search box, so the long list of games is one
 * search away instead of a long scroll; the search text lives in the
 * address too (`?table-search=rust`).
 */
export function ComparePlansTable({
	plans,
	rows,
}: {
	plans: ComparePlan[];
	rows: CompareRow[];
}) {
	const [picked, setPicked] = useUrlParam(
		"table-size",
		readTableSize,
		DEFAULT_TABLE_SIZE
	);
	const active = Math.max(
		0,
		plans.findIndex((plan) => planSizeSlug(plan) === picked)
	);
	const onPick = useCallback(
		(event: React.MouseEvent<HTMLButtonElement>) => {
			setPicked(event.currentTarget.dataset.size ?? DEFAULT_TABLE_SIZE);
		},
		[setPicked]
	);
	const hiddenOnPhone = (index: number) => index !== active && "max-md:hidden";
	const [query, setQuery] = useUrlParam("table-search", readQuery, "");
	const gameRows = rows.filter((row) => row.search !== undefined).length;
	const shown = useMemo(
		() =>
			rows.filter(
				(row) => row.search === undefined || matchesQuery(row.search, query)
			),
		[query, rows]
	);
	const gamesShown = shown.length - (rows.length - gameRows);
	const clearQuery = useCallback(() => setQuery(""), [setQuery]);

	return (
		<>
			{gameRows ? (
				<GameSearchField
					className="mb-4 sm:max-w-xs"
					count={gamesShown}
					onChange={setQuery}
					value={query}
				/>
			) : null}
			<fieldset className="mb-4 flex flex-wrap gap-1.5 md:hidden">
				<legend className="sr-only">Plan to show</legend>
				{plans.map((plan, index) => (
					<button
						aria-pressed={index === active}
						className={cn(TOGGLE, index === active ? TOGGLE_ON : TOGGLE_OFF)}
						data-size={planSizeSlug(plan)}
						key={plan.id}
						onClick={onPick}
						type="button"
					>
						{plan.name}
					</button>
				))}
			</fieldset>
			<Table className="lg:table-fixed" striped>
				<TableHeader>
					<TableRow>
						<TableHead className="w-[45%] text-muted-foreground md:w-auto lg:w-56">
							Plan
						</TableHead>
						{plans.map((plan, index) => (
							<TableHead
								className={cn(
									"py-4 font-[450] text-foreground text-lg tracking-[-0.03em]",
									hiddenOnPhone(index)
								)}
								key={plan.id}
							>
								{plan.name}
							</TableHead>
						))}
					</TableRow>
				</TableHeader>
				<TableBody>
					{shown.map((row) => (
						<TableRow key={row.key}>
							<TableCell className="whitespace-normal">{row.label}</TableCell>
							{row.cells.map((cell, index) => (
								<TableCell
									className={cn(
										"whitespace-normal",
										row.numeric && "tabular-nums",
										hiddenOnPhone(index)
									)}
									key={plans[index]?.id ?? index}
								>
									{cell}
								</TableCell>
							))}
						</TableRow>
					))}
				</TableBody>
			</Table>
			{gameRows && !gamesShown ? (
				<NoGameMatch className="mt-3" onClear={clearQuery} />
			) : null}
		</>
	);
}
