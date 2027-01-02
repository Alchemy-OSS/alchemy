"use client";

import { matchesQuery } from "@alchemy/shared/word-search";
import {
	PILL,
	PILL_BAR,
	PILL_MARK,
	PILL_OFF,
	PILL_ON,
	SlideFrame,
	SlideMark,
} from "@alchemy/ui/components/tab-slide";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { useTabSlide } from "@alchemy/ui/hooks/use-tab-slide";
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

/** The table; below `md` only the column of the plan at `active` shows. */
function PlanTable({
	active,
	plans,
	rows,
}: {
	active: number;
	plans: ComparePlan[];
	rows: CompareRow[];
}) {
	const hiddenOnPhone = (index: number) => index !== active && "max-md:hidden";
	return (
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
				{rows.map((row) => (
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
	);
}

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
	const sizes = plans.map(planSizeSlug);
	const size = sizes.includes(picked) ? picked : (sizes[0] ?? picked);
	const slide = useTabSlide<string>({ onTab: setPicked, tab: size });
	const { to } = slide;
	const onPick = useCallback(
		(event: React.MouseEvent<HTMLButtonElement>) => {
			to(event.currentTarget.dataset.tab ?? DEFAULT_TABLE_SIZE);
		},
		[to]
	);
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
			<fieldset className="mb-4 md:hidden">
				<legend className="sr-only">Plan to show</legend>
				<div className={cn(PILL_BAR, "flex flex-wrap gap-1.5")}>
					{plans.map((plan, index) => (
						<button
							aria-pressed={sizes[index] === size}
							className={cn(PILL, sizes[index] === size ? PILL_ON : PILL_OFF)}
							data-tab={sizes[index]}
							key={plan.id}
							onClick={onPick}
							type="button"
						>
							{plan.name}
						</button>
					))}
					<SlideMark className={PILL_MARK} ref={slide.mark} />
				</div>
			</fieldset>
			{/* The pills stay on screen above the plan that comes in. */}
			<SlideFrame className="scroll-mt-28" ref={slide.frame}>
				{sizes.map((each, index) =>
					slide.shows(each) ? (
						<div data-pane={each} key={each}>
							<PlanTable active={index} plans={plans} rows={shown} />
						</div>
					) : null
				)}
			</SlideFrame>
			{gameRows && !gamesShown ? (
				<NoGameMatch className="mt-3" onClear={clearQuery} />
			) : null}
		</>
	);
}
