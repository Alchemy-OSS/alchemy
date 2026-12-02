import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@alchemy/shared/brand";
import { cn } from "@alchemy/ui/lib/utils";
import { X } from "lucide-react";

/** The mark without its bubble: every part of the path but the last. */
const NO_BUBBLE_PATH = BRAND_MARK_PATH.slice(
	0,
	BRAND_MARK_PATH.lastIndexOf("M")
);

/** A loud backdrop, to show what the mark must not sit on. */
const BUSY_BACKDROP = {
	backgroundImage:
		"repeating-linear-gradient(135deg, #ff5d73 0 18px, #ffb224 18px 36px, #2fbf71 36px 54px, #3b82f6 54px 72px)",
};

function Mark({
	children,
	className,
	style,
}: {
	children: React.ReactNode;
	className?: string;
	style?: React.CSSProperties;
}) {
	return (
		<svg
			aria-hidden
			className={cn("h-auto w-[34%] overflow-visible", className)}
			style={style}
			viewBox={BRAND_MARK_VIEWBOX}
			xmlns="http://www.w3.org/2000/svg"
		>
			{children}
		</svg>
	);
}

const WHOLE = (
	<path d={BRAND_MARK_PATH} fill="currentColor" fillRule="evenodd" />
);

/** Ways the mark gets spoiled, each drawn so nobody has to guess. */
const DONTS: readonly {
	art: React.ReactNode;
	rule: string;
	tile?: React.CSSProperties;
}[] = [
	{
		art: (
			<Mark>
				<defs>
					<linearGradient id="brand-dont-tint" x1="0" x2="1" y1="0" y2="1">
						<stop offset="0" stopColor="#8b5cf6" />
						<stop offset="1" stopColor="#ec4899" />
					</linearGradient>
				</defs>
				<path
					d={BRAND_MARK_PATH}
					fill="url(#brand-dont-tint)"
					fillRule="evenodd"
				/>
			</Mark>
		),
		rule: "Tint it or fill it with a gradient",
	},
	{
		art: <Mark style={{ transform: "scale(1.5, 0.78)" }}>{WHOLE}</Mark>,
		rule: "Stretch or squash it",
	},
	{
		art: <Mark style={{ transform: "rotate(-18deg)" }}>{WHOLE}</Mark>,
		rule: "Tilt it",
	},
	{
		art: (
			<Mark>
				<path
					d={BRAND_MARK_PATH}
					fill="none"
					stroke="currentColor"
					strokeLinejoin="round"
					strokeWidth={1.6}
				/>
			</Mark>
		),
		rule: "Outline it",
	},
	{
		art: (
			<Mark>
				<path d={NO_BUBBLE_PATH} fill="currentColor" fillRule="evenodd" />
			</Mark>
		),
		rule: "Drop the bubble",
	},
	{
		art: <Mark className="text-white">{WHOLE}</Mark>,
		rule: "Put it on a busy picture",
		tile: BUSY_BACKDROP,
	},
];

export function BrandDonts() {
	return (
		<ul className="grid grid-cols-2 gap-x-3 gap-y-8 lg:grid-cols-3">
			{DONTS.map((dont) => (
				<li key={dont.rule}>
					<div
						className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-2xl bg-card"
						style={dont.tile}
					>
						{dont.art}
						<span className="absolute top-3 left-3 flex size-6 items-center justify-center rounded-full bg-destructive text-white">
							<X aria-hidden className="size-3.5" strokeWidth={2.5} />
						</span>
					</div>
					<p className="px-1 pt-3 text-sm">
						<span className="sr-only">Do not: </span>
						{dont.rule}
					</p>
				</li>
			))}
		</ul>
	);
}
