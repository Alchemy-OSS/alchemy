import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@alchemy/shared/brand";
import { cn } from "@alchemy/ui/lib/utils";

/*
 * The mark's own measures, in its units (packages/shared/src/brand.ts): the
 * drawing spans x 6 to 58 and y 5 to 55, and an open eye is 7 wide and 11.5
 * tall.
 */
const EYE_WIDTH = 7;
const EYE = 11.5;
const LEFT = 6;
const RIGHT = 58;
const TOP = 5;
const BOTTOM = 55;
const MIDDLE_X = (LEFT + RIGHT) / 2;
const MIDDLE_Y = (TOP + BOTTOM) / 2;

/**
 * A spare eye on each side, to show the size of the gap: lying down beside
 * the mark, standing above and below it. Each is [x, y, width, height].
 */
const SPACERS = [
	[LEFT - EYE, MIDDLE_Y - EYE_WIDTH / 2, EYE, EYE_WIDTH],
	[RIGHT, MIDDLE_Y - EYE_WIDTH / 2, EYE, EYE_WIDTH],
	[MIDDLE_X - EYE_WIDTH / 2, TOP - EYE, EYE_WIDTH, EYE],
	[MIDDLE_X - EYE_WIDTH / 2, BOTTOM, EYE_WIDTH, EYE],
] as const;

/** The mark inside its clear space: the height of one eye on every side. */
export function ClearSpace({ className }: { className?: string }) {
	const x = LEFT - EYE;
	const y = TOP - EYE;
	const width = RIGHT - LEFT + EYE * 2;
	const height = BOTTOM - TOP + EYE * 2;
	return (
		<svg
			aria-label="The mark with clear space of one eye's height on every side"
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
			{SPACERS.map(([left, top, wide, tall]) => (
				<rect
					fill="currentColor"
					height={tall}
					key={`${left}-${top}`}
					opacity={0.16}
					rx={EYE_WIDTH / 2}
					width={wide}
					x={left}
					y={top}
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
