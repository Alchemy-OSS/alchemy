import {
	type BagRow,
	Bags,
	coil,
	Sentry,
	stripes,
	Tower,
} from "./base-defense-parts";

/** Night stars, kept right of the page title. */
const STARS = Array.from({ length: 34 }, (_, index) => ({
	r: index % 6 === 0 ? 1.6 : 1,
	x: 620 + ((index * 293 + 70) % 980),
	y: 12 + ((index * index * 31 + index * 47) % 168),
}));

/** Left edges of the blast-wall slabs, with a gap for the gate. */
const SLAB_XS = Array.from({ length: 28 }, (_, index) => index * 61 - 20);
const SLABS = SLAB_XS.filter((x) => x + 58 < 694 || x > 906);
const WALL = SLABS.map((x) => `M${x} 318V244l6-8h46l6 8V318z`).join("");
const WALL_FOOT = SLABS.map((x) => `M${x} 302h58v16h-58z`).join("");
const WALL_WIRE = `${coil(-10, 680, 228, 8)}${coil(912, 1610, 228, 8)}`;

/** Floodlight towers behind the wall: x, height. */
const TOWERS = [
	[330, 96],
	[660, 124],
	[1210, 206],
	[1470, 170],
] as const;

/** Light thrown forward by each lamp bank onto the ground. */
const BEAMS =
	"M318 232L180 440H480L342 232zM648 196L470 440H830L672 196zM1194 122L1020 440H1410L1226 122zM1456 158L1290 440H1600V320L1484 158z";

/** Tracer bursts from guns out of sight behind the wall: x, y, length, angle. */
const FAR_TRACERS = [
	[1290, 246, 360, -58],
	[1330, 250, 300, -64],
	[1080, 244, 260, -72],
] as const;

/** Black stripes of the gate boom. */
const BOOM = Array.from({ length: 11 }, (_, index) => 724 + index * 16);

/** Centre dashes of the road, growing towards the viewer: y, half width, height. */
const DASHES = [
	[326, 2, 6],
	[344, 3, 10],
	[368, 4, 16],
	[400, 5, 24],
] as const;

/** Sandbag nest around a sentry, centred on x. */
const nest = (cx: number): BagRow[] => [
	[cx - 66, 332, 6, 20, 14],
	[cx - 55, 318, 5, 20, 14],
	[cx - 33, 304, 3, 20, 14],
];

/** Foreground sandbag walls. */
const FRONT_BAGS: BagRow[] = [
	[30, 420, 9, 40, 20],
	[50, 400, 8, 40, 20],
	[80, 380, 6, 40, 20],
	[1170, 420, 10, 40, 20],
	[1190, 400, 9, 40, 20],
	[1230, 380, 7, 40, 20],
];

export function BaseDefenseScene() {
	return (
		<>
			<svg
				aria-hidden="true"
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				{STARS.map((star) => (
					<circle
						cx={star.x}
						cy={star.y}
						fill="var(--bd-star)"
						key={`${star.x}-${star.y}`}
						r={star.r}
					/>
				))}
				<path
					d="M780 120h280a8 8 0 0 1 0 16H780a8 8 0 0 1 0-16zM1250 156h240a7 7 0 0 1 0 14h-240a7 7 0 0 1 0-14zM960 176h150a6 6 0 0 1 0 12H960a6 6 0 0 1 0-12z"
					fill="var(--bd-cloud)"
				/>
				<g className="game-drift">
					<path
						d="M1086 128q-30 40 4 96"
						fill="none"
						stroke="var(--bd-smoke)"
						strokeWidth="3"
					/>
					<circle
						className="game-pulse"
						cx="1084"
						cy="96"
						fill="var(--bd-flare-halo)"
						r="52"
					/>
					<path d="M1062 82a22 16 0 0 1 44 0z" fill="var(--bd-chute)" />
					<path
						d="M1062 82L1084 98L1106 82M1084 82V98"
						fill="none"
						stroke="var(--bd-chute)"
						strokeWidth="1.2"
					/>
					<circle cx="1084" cy="98" fill="var(--bd-flare)" r="6" />
				</g>
			</svg>
			<svg
				aria-hidden="true"
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<path
					d="M0 440V214q120-26 260-8q130 16 250-10q140-24 290 4q150 26 280-6q130-28 280 2q100 18 240-6V440z"
					fill="var(--bd-hill-far)"
				/>
				{FAR_TRACERS.map(([x, y, length, angle]) => (
					<path
						d={`M0 0H${length}`}
						key={x}
						stroke="var(--bd-tracer-far)"
						strokeDasharray="22 30"
						strokeWidth="2.5"
						transform={`translate(${x} ${y}) rotate(${angle})`}
					/>
				))}
				<path d="M940 252a100 66 0 0 1 200 0z" fill="var(--bd-hangar)" />
				<path
					d="M972 252v-38M1006 252v-56M1040 252v-62M1074 252v-56M1108 252v-38"
					stroke="var(--bd-hangar-dark)"
					strokeWidth="3"
				/>
				{TOWERS.map(([x, h]) => (
					<Tower h={h} key={x} x={x} y={318} />
				))}
				<path d="M0 440V316H1600V440z" fill="var(--bd-ground)" />
				<rect fill="var(--bd-yard)" height="88" width="168" x="716" y="232" />
				<path
					d="M802 318v-48h52v48zM796 270h64v-8h-64z"
					fill="var(--bd-booth)"
				/>
				<rect fill="var(--bd-window)" height="14" width="36" x="810" y="278" />
				<path d={WALL} fill="var(--bd-wall)" />
				<path d={WALL_FOOT} fill="var(--bd-wall-dark)" />
				<path
					d={WALL_WIRE}
					fill="none"
					stroke="var(--bd-wire)"
					strokeWidth="1.6"
				/>
				<path
					d="M694 324V214h22v110zM884 324V214h22v110z"
					fill="var(--bd-pillar)"
				/>
				<path
					d="M694 214h22v10h-22zM694 234h22v10h-22zM884 214h22v10h-22zM884 234h22v10h-22z"
					fill="var(--bd-hazard)"
				/>
				<circle
					className="game-pulse"
					cx="705"
					cy="206"
					fill="var(--bd-beacon)"
					r="6"
				/>
				<circle
					className="game-pulse"
					cx="895"
					cy="206"
					fill="var(--bd-beacon)"
					r="6"
				/>
				<path d="M716 318H884L1090 440H510z" fill="var(--bd-road)" />
				{DASHES.map(([y, half, h]) => (
					<rect
						fill="var(--bd-hazard)"
						height={h}
						key={y}
						width={half * 2}
						x={800 - half}
						y={y}
					/>
				))}
				<path d="M716 282h174v16H716z" fill="var(--bd-hazard)" />
				{BOOM.map((x) => (
					<rect
						fill="var(--bd-stripe)"
						height="16"
						key={x}
						width="8"
						x={x}
						y="282"
					/>
				))}
				<path
					d="M700 270h22v32h-22zM872 296h12v28h-12z"
					fill="var(--bd-gun-dark)"
				/>
				<path d={BEAMS} fill="var(--bd-beam)" />
				<Bags rows={nest(610)} />
				<Bags rows={nest(1000)} />
				<Sentry angle={-32} s={1.15} x={604} y={280} />
				<Sentry angle={-24} s={1.15} x={994} y={280} />
				<path
					d="M452 382l10-30h96l10 30zM1032 382l10-30h96l10 30z"
					fill="var(--bd-hazard)"
				/>
				<path
					d={`${stripes(460, 352, 100, 30)}${stripes(1040, 352, 100, 30)}`}
					fill="var(--bd-stripe)"
				/>
				<path
					d="M1158 424v-44h56v44zM1166 380v-16h44v16z"
					fill="var(--bd-crate)"
				/>
				<path
					d="M1158 396h56M1158 410h56M1166 372h44"
					stroke="var(--bd-crate-dark)"
					strokeWidth="3"
				/>
				<path d="M0 440V424q400-12 800-2t800-4V440z" fill="var(--bd-front)" />
				<Bags rows={FRONT_BAGS} />
				<path
					d={`${coil(0, 470, 432, 11)}${coil(1130, 1610, 432, 11)}`}
					fill="none"
					stroke="var(--bd-wire-front)"
					strokeWidth="2"
				/>
			</svg>
		</>
	);
}
