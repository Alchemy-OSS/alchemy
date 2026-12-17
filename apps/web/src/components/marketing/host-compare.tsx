"use client";

import {
	formatCents,
	SELLABLE_PLAN_LIST,
	USAGE_MINIMUM_MONTHLY_CENTS,
} from "@alchemy/shared/plans";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { cn } from "@alchemy/ui/lib/utils";
import { Check, Minus } from "lucide-react";
import { useCallback } from "react";

import { HOURS_PER_MONTH } from "@/lib/format";
import {
	alchemyMaths,
	alchemyMonthly,
	COMPARE_HOURS,
	COMPARE_SIZES_MB,
	COMPARED_ON,
	type CompareHours,
	compareFeatures,
	compareRows,
	compareVerdict,
	multipleLabel,
	RIVAL_HOSTS,
	type Support,
	USD_PER_EUR,
} from "@/lib/host-compare";
import {
	compareHoursFor,
	compareSizeFor,
	DEFAULT_COMPARE_HOURS,
	DEFAULT_COMPARE_MEMORY,
	memorySlug,
	readCompareHours,
	readCompareMemory,
} from "@/lib/marketing-choices";
import { useUrlParam } from "@/lib/use-url-param";

import { Section } from "./section";

/** Alchemy's plan for each size compared. */
const PLANS = new Map(
	COMPARE_SIZES_MB.map((size) => [
		size,
		SELLABLE_PLAN_LIST.find((plan) => plan.memoryMb === size),
	])
);

/** The pill buttons that set size and play time. */
const TOGGLE =
	"h-9 rounded-full px-3.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";
const TOGGLE_ON = "bg-foreground text-background";
const TOGGLE_OFF =
	"text-muted-foreground hover:bg-subtle hover:text-foreground";

/**
 * First column stays put while the host columns scroll on phones. It is
 * opaque, so on striped rows it carries the stripe as a solid colour.
 */
const STICKY_CELL =
	"sticky left-0 z-10 bg-background [tbody>tr:nth-child(odd)>&]:bg-[color-mix(in_srgb,var(--foreground)_3%,var(--background))]";

function hoursLabel(hours: CompareHours): string {
	if (hours === 24) {
		return "Always on";
	}
	return `${hours} ${hours === 1 ? "hour" : "hours"} a day`;
}

function SupportCell({ note, support }: { note?: string; support: Support }) {
	if (support === "partly") {
		return <span className="text-muted-foreground text-sm">{note}</span>;
	}
	if (support === "yes") {
		return (
			<>
				<Check aria-hidden className="size-4" />
				<span className="sr-only">Yes</span>
			</>
		);
	}
	return (
		<>
			<Minus aria-hidden className="size-4 text-muted-foreground/50" />
			<span className="sr-only">No, or not stated</span>
		</>
	);
}

/**
 * The pricing page's comparison with other hosts: one bar per host for the
 * same server and the same play time, cheapest first, wherever Alchemy lands;
 * then what each host's own pages say it can do. Size and play time live in
 * the address (`?compare-memory=8gb&compare-hours=8`) for reload and Back.
 * `hourly` (`showsHourly`, read on the server): without it Alchemy's price
 * is always its flat monthly price, as the hosted service sells.
 */
export function HostCompare({ hourly }: { hourly: boolean }) {
	const [hoursParam, setHoursParam] = useUrlParam(
		"compare-hours",
		readCompareHours,
		DEFAULT_COMPARE_HOURS
	);
	const [memoryParam, setMemoryParam] = useUrlParam(
		"compare-memory",
		readCompareMemory,
		DEFAULT_COMPARE_MEMORY
	);
	const hours = compareHoursFor(hoursParam);
	const size = compareSizeFor(memoryParam);
	const onHoursClick = useCallback(
		(event: React.MouseEvent<HTMLButtonElement>) => {
			setHoursParam(event.currentTarget.dataset.hours ?? DEFAULT_COMPARE_HOURS);
		},
		[setHoursParam]
	);
	const onSizeClick = useCallback(
		(event: React.MouseEvent<HTMLButtonElement>) => {
			setMemoryParam(
				event.currentTarget.dataset.memory ?? DEFAULT_COMPARE_MEMORY
			);
		},
		[setMemoryParam]
	);

	const plan = PLANS.get(size);
	if (!plan) {
		return null;
	}

	const rates = {
		asleepHourlyCents: plan.priceHibernatedHourlyCents,
		hourlyCents: plan.priceHourlyCents,
		monthlyCents: plan.priceMonthlyCents,
	};
	const alchemy = alchemyMonthly(
		rates,
		hours,
		HOURS_PER_MONTH,
		USAGE_MINIMUM_MONTHLY_CENTS,
		hourly
	);
	const rows = compareRows(alchemy, size, hours, HOURS_PER_MONTH);
	const top = Math.max(...rows.map((row) => row.cents));

	return (
		<Section className="pt-0 pb-12 sm:pt-0 sm:pb-16" id="compare">
			<h2 className="mb-2 font-[450] text-2xl tracking-[-0.045em] sm:text-[32px]">
				Alchemy next to other hosts
			</h2>
			<p className="mb-8 max-w-xl text-muted-foreground">
				A Minecraft server for one month, at each host's own price. Pick its
				size and how much you play.
			</p>

			<div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3">
				<fieldset className="flex flex-wrap gap-1.5">
					<legend className="sr-only">Server size</legend>
					{COMPARE_SIZES_MB.map((entry) => (
						<button
							aria-pressed={entry === size}
							className={cn(TOGGLE, entry === size ? TOGGLE_ON : TOGGLE_OFF)}
							data-memory={memorySlug(entry)}
							key={entry}
							onClick={onSizeClick}
							type="button"
						>
							{entry / 1024} GB
						</button>
					))}
				</fieldset>
				<fieldset className="flex flex-wrap gap-1.5">
					<legend className="sr-only">Hours online a day</legend>
					{COMPARE_HOURS.map((entry) => (
						<button
							aria-pressed={entry === hours}
							className={cn(TOGGLE, entry === hours ? TOGGLE_ON : TOGGLE_OFF)}
							data-hours={entry}
							key={entry}
							onClick={onHoursClick}
							type="button"
						>
							{hoursLabel(entry)}
						</button>
					))}
				</fieldset>
			</div>
			<p className="mb-6 text-[13px] text-muted-foreground tabular-nums">
				Alchemy's {plan.name} plan:{" "}
				{alchemyMaths(rates, alchemy, USAGE_MINIMUM_MONTHLY_CENTS, hourly)}
			</p>

			<ol className="grid gap-1">
				{rows.map((row) => (
					<li
						className={cn(
							"grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-xl px-4 py-4 sm:grid-cols-[13rem_minmax(0,1fr)_7.5rem_3.5rem]",
							row.isAlchemy ? "bg-card" : "text-muted-foreground"
						)}
						key={row.id}
					>
						<div className="min-w-0">
							<p
								className={cn(
									"font-medium text-[15px]",
									row.isAlchemy && "text-foreground"
								)}
							>
								{row.name}
							</p>
							<p className="text-[13px] text-muted-foreground">{row.billing}</p>
						</div>
						<div
							aria-hidden
							className="col-span-2 row-start-2 h-2.5 sm:col-span-1 sm:row-start-auto"
						>
							<div
								className={cn(
									"h-full min-w-1 rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none",
									row.isAlchemy ? "bg-foreground" : "bg-muted-foreground/30"
								)}
								style={{ width: `${(row.cents / top) * 100}%` }}
							/>
						</div>
						<p
							className={cn(
								"whitespace-nowrap text-right font-[450] text-lg tabular-nums tracking-[-0.03em]",
								row.isAlchemy && "text-foreground"
							)}
						>
							{formatCents(row.cents)}
							<span className="ml-1 font-normal text-muted-foreground text-xs tracking-normal sm:hidden">
								{row.isAlchemy ? "" : multipleLabel(row.multiple)}
							</span>
						</p>
						<p className="hidden text-right text-sm tabular-nums sm:block">
							{row.isAlchemy ? "" : multipleLabel(row.multiple)}
						</p>
					</li>
				))}
			</ol>
			<p aria-live="polite" className="mt-4 max-w-2xl text-[15px]">
				{compareVerdict(rows)}{" "}
				<span className="text-muted-foreground">
					The number on the right is each host's price as a multiple of
					Alchemy's.
				</span>
			</p>

			<h3 className="mt-14 mb-4 font-medium text-[15px]">What you get</h3>
			<Table className="min-w-[720px]" striped>
				<TableHeader>
					<TableRow>
						<TableHead className={cn(STICKY_CELL, "min-w-52")}>
							<span className="sr-only">Feature</span>
						</TableHead>
						<TableHead className="min-w-24 py-4 font-medium text-foreground">
							Alchemy
						</TableHead>
						{RIVAL_HOSTS.map((host) => (
							<TableHead
								className="min-w-24 py-4 font-normal text-muted-foreground"
								key={host.id}
							>
								{host.name}
							</TableHead>
						))}
					</TableRow>
				</TableHeader>
				<TableBody>
					{compareFeatures(hourly).map((feature) => (
						<TableRow key={feature.label}>
							<TableCell className={cn(STICKY_CELL, "text-muted-foreground")}>
								{feature.label}
							</TableCell>
							<TableCell>
								<SupportCell support={feature.alchemy} />
							</TableCell>
							{RIVAL_HOSTS.map((host) => {
								const cell = feature.rivals[host.id] ?? "no";
								return (
									<TableCell className="text-muted-foreground" key={host.id}>
										{typeof cell === "string" ? (
											<SupportCell support={cell} />
										) : (
											<SupportCell note={cell.note} support="partly" />
										)}
									</TableCell>
								);
							})}
						</TableRow>
					))}
				</TableBody>
			</Table>

			<p className="mt-6 max-w-3xl text-[13px] text-muted-foreground leading-relaxed">
				Prices and features were read on {COMPARED_ON} from each host's own
				pages:{" "}
				{RIVAL_HOSTS.map((host, index) => (
					<span key={host.id}>
						{index > 0 ? ", " : ""}
						<a
							className="underline underline-offset-4 transition-colors hover:text-foreground"
							href={host.source}
							rel="nofollow noopener"
							target="_blank"
						>
							{host.name}
						</a>
					</span>
				))}
				. They are prices for paying month by month, in US dollars, without
				first-month discounts. Shockbyte's is its "30% off for life" price for
				monthly billing, since that is what it charges every month; its lower
				yearly price means paying a year up front. Euro prices are converted at
				1 EUR = {USD_PER_EUR} USD. Alchemy's prices are plus local tax. A dash
				means the host does not offer it, or its pages do not say. Other hosts
				change their prices; check theirs before you choose.
			</p>
		</Section>
	);
}
