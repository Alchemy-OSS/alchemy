"use client";

import {
	formatCents,
	SELLABLE_PLAN_LIST,
	USAGE_MINIMUM_MONTHLY_CENTS,
} from "@alchemy/shared/plans";
import { cn } from "@alchemy/ui/lib/utils";
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useState,
} from "react";

import {
	BILLED_PER_STARTED_HOUR,
	PLUS_LOCAL_TAX,
	USAGE_MINIMUM_NOTE,
} from "@/lib/copy";
import { formatMemory, HOURS_PER_MONTH } from "@/lib/format";
import {
	DEFAULT_HOURS,
	DEFAULT_SIZE,
	planSizeSlug,
	readHours,
	readSize,
} from "@/lib/marketing-choices";
import { plansOnSale } from "@/lib/plans-view";
import {
	axisTopCents,
	breakEvenHoursPerDay,
	HOURS_PER_DAY,
	usageEstimate,
} from "@/lib/price-estimate";
import { useOpenRegions } from "@/lib/use-billing";
import { useUrlParam } from "@/lib/use-url-param";
import { Section } from "./section";

/**
 * How long the slider rests before its hours go into the address: a drag
 * writes once, and browsers that limit address changes per second are never
 * hit.
 */
const ADDRESS_SETTLE_MS = 250;
/** Marks under the slider. */
const HOUR_MARKS = [0, 6, 12, 18, 24] as const;
/** Width of the slider's handle; the chart is inset by half of it so both line up. */
const HANDLE_PX = 28;
/** Gap between the two prices, in percent of the chart's height, the difference label needs to sit between them. */
const LABEL_FITS_PERCENT = 16;
/** How far above the higher price the label sits when it does not fit between. */
const LABEL_LIFT_PX = 24;
/** Points drawn per hour on the usage line. */
const STEPS_PER_HOUR = 2;

const PLANS = SELLABLE_PLAN_LIST.map((plan) => ({
	asleepHourlyCents: plan.priceHibernatedHourlyCents,
	hourlyCents: plan.priceHourlyCents,
	id: plan.id,
	memory: formatMemory(plan.memoryMb),
	monthlyCents: plan.priceMonthlyCents,
	name: plan.name,
	size: planSizeSlug(plan),
}));

/** Whole dollars for the chart's axis: "$30". */
const axisLabel = (cents: number) => `$${Math.round(cents / 100)}`;

function hoursText(hours: number): string {
	if (hours === 0) {
		return "Asleep all month";
	}
	if (hours === HOURS_PER_DAY) {
		return "Online all month";
	}
	return `${hours} ${hours === 1 ? "hour" : "hours"} a day`;
}

/** One line: which way of paying is cheaper for this plan, and until when. */
function verdict(breakEven: ReturnType<typeof breakEvenHoursPerDay>): string {
	if (breakEven.hours === null) {
		return breakEven.cheaper === "usage"
			? "Paying by the hour is cheaper however much you play."
			: "The flat monthly price is cheaper however much you play.";
	}
	const hours = Math.floor(breakEven.hours);
	return `Paying by the hour is cheaper up to about ${hours} ${hours === 1 ? "hour" : "hours"} a day. Past that, take the flat monthly price.`;
}

function Row({
	cheaper,
	detail,
	label,
	price,
}: {
	cheaper: boolean;
	detail: string;
	label: string;
	price: string;
}) {
	return (
		<div
			className={cn(
				"flex items-baseline justify-between gap-4 rounded-xl px-4 py-4 transition-colors",
				cheaper ? "bg-card" : "text-muted-foreground"
			)}
		>
			<div>
				<p className="flex items-center gap-2 font-medium text-[15px]">
					{label}
					{cheaper ? (
						<span className="rounded-full bg-foreground px-2 py-0.5 font-medium text-[11px] text-background">
							Cheaper
						</span>
					) : null}
				</p>
				<p className="mt-0.5 text-muted-foreground text-sm">{detail}</p>
			</div>
			<p className="shrink-0 whitespace-nowrap font-[450] text-2xl tabular-nums tracking-[-0.04em]">
				{price}
				<span className="ml-1 font-normal text-muted-foreground text-sm tracking-normal">
					a month
				</span>
			</p>
		</div>
	);
}

/**
 * The pricing page's estimator: pick a plan, drag how many hours a day the
 * server is online, and see what a month costs by the hour and at the flat
 * price, on a chart of the whole range from asleep all month to always on.
 * Both choices live in the address (`?size=large&hours=8`), so reload, Back
 * and Forward keep them.
 */
export function PriceEstimator() {
	const sliderId = useId();
	const [size, setSize] = useUrlParam("size", readSize, DEFAULT_SIZE);
	const [savedHours, setSavedHours] = useUrlParam(
		"hours",
		readHours,
		DEFAULT_HOURS
	);
	// While the slider moves, its hours show at once and reach the address
	// when it rests.
	const [draftHours, setDraftHours] = useState<string | null>(null);
	const hours = Number(draftHours ?? savedHours);

	useEffect(() => {
		if (draftHours === null) {
			return;
		}
		const timer = window.setTimeout(() => {
			setSavedHours(draftHours);
			setDraftHours(null);
		}, ADDRESS_SETTLE_MS);
		return () => window.clearTimeout(timer);
	}, [draftHours, setSavedHours]);

	// Only plans on sale in an open region (all of them before any is known).
	const openRegions = useOpenRegions();
	const onSale = plansOnSale(SELLABLE_PLAN_LIST, openRegions).map((p) => p.id);
	const shown = PLANS.filter((entry) => onSale.includes(entry.id));
	const plans = shown.length > 0 ? shown : PLANS;
	const plan = plans.find((entry) => entry.size === size) ?? plans[0];

	const onPlanClick = useCallback(
		(event: React.MouseEvent<HTMLButtonElement>) => {
			setSize(event.currentTarget.dataset.size ?? DEFAULT_SIZE);
		},
		[setSize]
	);
	const onHoursChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => {
			setDraftHours(readHours(event.target.value));
		},
		[]
	);

	const chart = useMemo(() => {
		if (!plan) {
			return null;
		}
		const cost = (h: number) =>
			usageEstimate(plan, h, HOURS_PER_MONTH, USAGE_MINIMUM_MONTHLY_CENTS)
				.totalCents;
		const top = axisTopCents(Math.max(cost(HOURS_PER_DAY), plan.monthlyCents));
		const x = (h: number) => (h / HOURS_PER_DAY) * 100;
		const y = (cents: number) => 100 - (cents / top) * 100;
		const points = Array.from(
			{ length: HOURS_PER_DAY * STEPS_PER_HOUR + 1 },
			(_, index) => index / STEPS_PER_HOUR
		);
		const usage = points.map((h) => `${x(h)},${y(cost(h))}`).join(" ");
		// What the cheaper way of paying comes to, as a filled area.
		const best = points
			.map((h) => `${x(h)},${y(Math.min(cost(h), plan.monthlyCents))}`)
			.join(" ");
		const breakEven = breakEvenHoursPerDay(
			plan,
			HOURS_PER_MONTH,
			USAGE_MINIMUM_MONTHLY_CENTS
		);
		// Between the two lines, for as long as paying by the hour costs less.
		const until = breakEven.hours ?? HOURS_PER_DAY;
		const cheaperHours =
			breakEven.hours === null && breakEven.cheaper === "monthly"
				? []
				: [...points.filter((h) => h < until), until];
		const saving = [
			...cheaperHours.map((h) => `${x(h)},${y(cost(h))}`),
			...cheaperHours
				.toReversed()
				.map((h) => `${x(h)},${y(plan.monthlyCents)}`),
		].join(" ");
		return {
			area: `0,100 ${best} 100,100`,
			breakEven,
			cost,
			monthlyY: y(plan.monthlyCents),
			saving,
			top,
			usage,
			x,
			y,
		};
	}, [plan]);

	if (!(plan && chart)) {
		return null;
	}

	const estimate = usageEstimate(
		plan,
		hours,
		HOURS_PER_MONTH,
		USAGE_MINIMUM_MONTHLY_CENTS
	);
	const usageCheaper = estimate.totalCents <= plan.monthlyCents;
	const at = chart.x(hours);
	// The half-way label sits just above its line: skip it when the flat price runs through it.
	const midLabelFits = Math.abs(chart.monthlyY - 45) > 9;
	const breakEvenX =
		chart.breakEven.hours === null ? null : chart.x(chart.breakEven.hours);
	// The difference label sits between the two prices. Where they are too
	// close for it to fit, it moves above both and leaves the lines clear.
	const usageY = chart.y(estimate.totalCents);
	const labelTop =
		Math.abs(usageY - chart.monthlyY) < LABEL_FITS_PERCENT
			? `calc(${Math.min(usageY, chart.monthlyY)}% - ${LABEL_LIFT_PX}px)`
			: `${(usageY + chart.monthlyY) / 2}%`;

	return (
		<Section className="pt-0 pb-12 sm:pt-0 sm:pb-16" id="estimate">
			<h2 className="mb-2 font-[450] text-2xl tracking-[-0.045em] sm:text-[32px]">
				What will it cost me?
			</h2>
			<p className="mb-8 max-w-xl text-muted-foreground">
				Pick a plan, then drag to how many hours a day your server is online.
			</p>
			<div className="grid gap-x-6 gap-y-10 lg:grid-cols-12 lg:items-end">
				<div className="min-w-0 lg:col-span-8">
					<fieldset className="mb-6 flex flex-wrap gap-1.5">
						<legend className="sr-only">Plan</legend>
						{plans.map((entry) => (
							<button
								aria-pressed={entry.id === plan.id}
								className={cn(
									"h-9 rounded-full px-3.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
									entry.id === plan.id
										? "bg-foreground text-background"
										: "text-muted-foreground hover:bg-subtle hover:text-foreground"
								)}
								data-size={entry.size}
								key={entry.id}
								onClick={onPlanClick}
								type="button"
							>
								{entry.name}
								<span className="ml-1.5 opacity-60">{entry.memory}</span>
							</button>
						))}
					</fieldset>

					<p className="mb-7 flex flex-wrap justify-end gap-x-4 gap-y-1 text-muted-foreground text-xs">
						<span className="flex items-center gap-1.5">
							<span className="h-0.5 w-4 rounded-full bg-foreground" />
							By the hour
						</span>
						<span className="flex items-center gap-1.5">
							<span className="w-4 border-muted-foreground border-t-2 border-dashed" />
							Flat monthly
						</span>
						<span className="flex items-center gap-1.5">
							<span className="size-2.5 rounded-[3px] bg-success/40" />
							What you save by the hour
						</span>
					</p>

					{/* The chart. Lines are SVG stretched to the box; labels and dots are HTML, so they stay crisp. */}
					<div
						aria-hidden
						className="relative h-56 sm:h-72"
						style={{ marginInline: HANDLE_PX / 2 }}
					>
						{[1, 0.5, 0].map((share) => (
							<div
								className="absolute inset-x-0 border-t border-dashed"
								key={share}
								style={{ top: `${100 - share * 100}%` }}
							>
								{share === 1 || (share > 0 && midLabelFits) ? (
									<span className="absolute -top-5 left-0 text-muted-foreground text-xs tabular-nums">
										{axisLabel(chart.top * share)}
									</span>
								) : null}
							</div>
						))}
						<svg
							className="absolute inset-0 size-full overflow-visible"
							preserveAspectRatio="none"
							viewBox="0 0 100 100"
						>
							<title>Monthly cost by hours online per day</title>
							<polygon className="fill-foreground/[0.06]" points={chart.area} />
							<polygon className="fill-success/20" points={chart.saving} />
							<line
								className="stroke-muted-foreground"
								strokeDasharray="5 5"
								strokeWidth="1.5"
								vectorEffect="non-scaling-stroke"
								x1="0"
								x2="100"
								y1={chart.monthlyY}
								y2={chart.monthlyY}
							/>
							<polyline
								className="fill-none stroke-foreground"
								points={chart.usage}
								strokeLinejoin="round"
								strokeWidth="2"
								vectorEffect="non-scaling-stroke"
							/>
						</svg>
						{breakEvenX === null ? null : (
							<div
								className="absolute bottom-0 w-px bg-border"
								style={{
									left: `${breakEvenX}%`,
									top: `${chart.monthlyY}%`,
								}}
							/>
						)}
						{/* Where the slider is, and what the two ways of paying differ by there. */}
						<div
							className={cn(
								"absolute w-[3px] -translate-x-1/2 rounded-full transition-[left,top,height] duration-150 ease-out motion-reduce:transition-none",
								usageCheaper ? "bg-success" : "bg-muted-foreground"
							)}
							style={{
								height: `${Math.abs(chart.y(estimate.totalCents) - chart.monthlyY)}%`,
								left: `${at}%`,
								top: `${Math.min(chart.y(estimate.totalCents), chart.monthlyY)}%`,
							}}
						/>
						<span
							className={cn(
								"absolute -translate-y-1/2 whitespace-nowrap rounded-full bg-secondary px-2 py-0.5 font-medium text-xs tabular-nums transition-[left,top] duration-150 ease-out motion-reduce:transition-none",
								at > 60
									? "-translate-x-[calc(100%+10px)]"
									: "translate-x-[10px]",
								!usageCheaper && "text-muted-foreground"
							)}
							style={{
								left: `${at}%`,
								top: labelTop,
							}}
						>
							{usageCheaper
								? `Save ${formatCents(Math.round(plan.monthlyCents - estimate.totalCents))}`
								: `${formatCents(Math.round(estimate.totalCents - plan.monthlyCents))} more by the hour`}
						</span>
						<div
							className="absolute inset-y-0 w-px bg-foreground/25 transition-[left] duration-150 ease-out motion-reduce:transition-none"
							style={{ left: `${at}%` }}
						/>
						<span
							className={cn(
								"absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-foreground transition-[left,top] duration-150 ease-out motion-reduce:transition-none",
								usageCheaper ? "bg-foreground" : "bg-background"
							)}
							style={{
								left: `${at}%`,
								top: `${chart.y(estimate.totalCents)}%`,
							}}
						/>
						<span
							className={cn(
								"absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-muted-foreground transition-[left] duration-150 ease-out motion-reduce:transition-none",
								usageCheaper ? "bg-background" : "bg-muted-foreground"
							)}
							style={{ left: `${at}%`, top: `${chart.monthlyY}%` }}
						/>
					</div>

					<label className="sr-only" htmlFor={sliderId}>
						Hours a day the server is online
					</label>
					<input
						aria-valuetext={hoursText(hours)}
						className={cn(
							// touch-pan-y: a sideways drag moves the handle and never turns into the browser's swipe back.
							"mt-3 block h-11 w-full cursor-pointer touch-pan-y appearance-none bg-transparent outline-none",
							"[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,var(--foreground)_var(--at),var(--border)_var(--at))]",
							"[&::-moz-range-progress]:h-1.5 [&::-moz-range-progress]:rounded-full [&::-moz-range-progress]:bg-foreground [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-border",
							"[&::-webkit-slider-thumb]:-mt-[11px] [&::-webkit-slider-thumb]:size-7 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-[3px] [&::-webkit-slider-thumb]:border-foreground [&::-webkit-slider-thumb]:bg-background [&::-webkit-slider-thumb]:shadow-sm [&::-webkit-slider-thumb]:transition-transform active:[&::-webkit-slider-thumb]:scale-110",
							"[&::-moz-range-thumb]:size-[22px] [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-[3px] [&::-moz-range-thumb]:border-foreground [&::-moz-range-thumb]:bg-background",
							"focus-visible:[&::-moz-range-thumb]:ring-4 focus-visible:[&::-moz-range-thumb]:ring-ring/40 focus-visible:[&::-webkit-slider-thumb]:ring-4 focus-visible:[&::-webkit-slider-thumb]:ring-ring/40"
						)}
						id={sliderId}
						max={HOURS_PER_DAY}
						min={0}
						onChange={onHoursChange}
						step={1}
						style={{ "--at": `${at}%` } as CSSProperties}
						type="range"
						value={hours}
					/>
					<div
						aria-hidden
						className="relative h-5 text-muted-foreground text-xs tabular-nums"
						style={{ marginInline: HANDLE_PX / 2 }}
					>
						{HOUR_MARKS.map((mark) => (
							<span
								className="absolute -translate-x-1/2 whitespace-nowrap first:translate-x-0 last:-translate-x-full"
								key={mark}
								style={{ left: `${chart.x(mark)}%` }}
							>
								{mark === 0 ? "Asleep" : null}
								{mark === HOURS_PER_DAY ? "Always on" : null}
								{mark > 0 && mark < HOURS_PER_DAY ? `${mark} h` : null}
							</span>
						))}
					</div>
				</div>

				<div aria-live="polite" className="lg:col-span-4 lg:pl-6">
					<p className="text-muted-foreground text-sm">
						{plan.name}, {plan.memory} memory
					</p>
					<p className="mt-1 font-[450] text-4xl tracking-[-0.05em] sm:text-5xl">
						{hoursText(hours)}
					</p>
					<p className="mt-2 mb-6 text-muted-foreground text-sm">
						About {Math.round(estimate.onlineHours)} hours online and{" "}
						{Math.round(estimate.asleepHours)} asleep in a month.
					</p>
					<Row
						cheaper={usageCheaper}
						detail="Only the hours it is online, less while asleep"
						label="By the hour"
						price={formatCents(Math.round(estimate.totalCents))}
					/>
					<Row
						cheaper={!usageCheaper}
						detail="One price, however much you play"
						label="Flat monthly"
						price={formatCents(plan.monthlyCents)}
					/>
					<p className="pt-4 text-sm">{verdict(chart.breakEven)}</p>
					<p className="mt-3 text-muted-foreground text-xs leading-relaxed">
						An estimate for one server. {BILLED_PER_STARTED_HOUR}{" "}
						{USAGE_MINIMUM_NOTE} Add-ons are not included. {PLUS_LOCAL_TAX}
					</p>
				</div>
			</div>
		</Section>
	);
}
