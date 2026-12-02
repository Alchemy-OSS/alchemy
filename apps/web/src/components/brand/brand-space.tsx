import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@alchemy/shared/brand";
import { cn } from "@alchemy/ui/lib/utils";

/*
 * The mark's own measures, in its units (packages/shared/src/brand.ts): the
 * drawing spans x 6 to 58 and y 3 to 57, and the bubble is 11 across.
 */
const BUBBLE = 11;
const LEFT = 6;
const RIGHT = 58;
const TOP = 3;
const BOTTOM = 57;
const MIDDLE_X = (LEFT + RIGHT) / 2;
const MIDDLE_Y = (TOP + BOTTOM) / 2;

/** Where a spare bubble sits on each side, to show the size of the gap. */
const SPACERS = [
	[LEFT - BUBBLE / 2, MIDDLE_Y],
	[RIGHT + BUBBLE / 2, MIDDLE_Y],
	[MIDDLE_X, TOP - BUBBLE / 2],
	[MIDDLE_X, BOTTOM + BUBBLE / 2],
] as const;

/** The mark inside its clear space: one bubble on every side. */
export function ClearSpace({ className }: { className?: string }) {
	const x = LEFT - BUBBLE;
	const y = TOP - BUBBLE;
	const width = RIGHT - LEFT + BUBBLE * 2;
	const height = BOTTOM - TOP + BUBBLE * 2;
	return (
		<svg
			aria-label="The mark with clear space of one bubble on every side"
			className={cn("h-auto", className)}
			role="img"
			viewBox={`${x} ${y} ${width} ${height}`}
			xmlns="http://www.w3.org/2000/svg"
		>
			<rect
				fill="currentColor"
				height={height}
				opacity={0.07}
				rx={5}
				width={width}
				x={x}
				y={y}
			/>
			{SPACERS.map(([cx, cy]) => (
				<circle
					cx={cx}
					cy={cy}
					fill="currentColor"
					key={`${cx}-${cy}`}
					opacity={0.16}
					r={BUBBLE / 2}
				/>
			))}
			<path d={BRAND_MARK_PATH} fill="currentColor" fillRule="evenodd" />
		</svg>
	);
}

/** Heights the mark is shown at, in pixels; the first is the smallest allowed. */
const SIZES = [16, 24, 32, 48, 72] as const;

/** The mark at a few sizes, down to the smallest one. */
export function SmallSizes() {
	return (
		<ul className="flex items-end gap-5 sm:gap-7">
			{SIZES.map((size) => (
				<li className="flex flex-col items-center gap-3" key={size}>
					<svg
						aria-hidden
						height={size}
						viewBox={BRAND_MARK_VIEWBOX}
						width={size}
						xmlns="http://www.w3.org/2000/svg"
					>
						<path d={BRAND_MARK_PATH} fill="currentColor" fillRule="evenodd" />
					</svg>
					<span className="text-muted-foreground text-xs tabular-nums">
						{size}
					</span>
				</li>
			))}
		</ul>
	);
}
