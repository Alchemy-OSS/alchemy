/**
 * The backdrop of the Team Fortress 2 Classified page: an original flat
 * illustration in the manner of a 1960s spy-film poster. Four team bases share
 * one canyon floor, a red barn, a blu office block, a green lair dug into a
 * rock and a yellow depot, and the four-way domination point stands between
 * them, its beacon blinking. A satellite crosses a ringed sun, and the escort's
 * finned car waits up front by a stack of team crates. Colours are CSS
 * variables (`--tf2c-*` in themes/tf2c.css): a hot saturated afternoon, and a
 * teal night with the windows, the beacon and the headlamps lit.
 */

import {
	BluOffice,
	DominationPoint,
	EscortCar,
	GreenLair,
	RedBarn,
	YellowDepot,
} from "./tf2c-parts";

const STARS = Array.from({ length: 48 }, (_, index) => {
	const x = (index * 211 + 37) % 1600;
	const y = 12 + ((index * 71) % 200);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** Flat-topped buttes along the horizon. */
const BUTTES =
	"M0 336V246H58L72 216H180L194 246H250L270 290H350L366 222H404L414 198H540L556 236H600L620 290H700L710 264H780L796 206H946L964 248H1030L1044 214H1160L1176 250H1216L1236 302H1310L1322 262H1430L1446 230H1500L1512 200H1600V336z";
const BUTTE_SHADE =
	"M180 216L194 246H250L270 290H232zM540 198L556 236H600L620 290H580zM946 206L964 248H1030L1044 266H990z";
const LEDGES =
	"M0 344V300H90L104 282H190L204 300H330L350 344zM1180 344L1196 310H1290L1302 290H1420L1436 312H1600V344z";

/** Crates up front, one per team, as [x, y, team]. */
const CRATES: [number, number, string][] = [
	[1250, 396, "blu"],
	[1296, 396, "red"],
	[1342, 396, "grn"],
	[1273, 352, "ylw"],
];

export function Tf2cScene() {
	return (
		<>
			{/* Stars, the ringed sun and a satellite, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--tf2c-star)" />
				<circle cx="1250" cy="112" fill="var(--tf2c-sun-ring)" r="92" />
				<circle cx="1250" cy="112" fill="var(--tf2c-sun-halo)" r="66" />
				<circle cx="1250" cy="112" fill="var(--tf2c-sun)" r="44" />
				<g fill="var(--tf2c-cloud)">
					<rect height="18" rx="9" width="220" x="860" y="150" />
					<rect height="14" rx="7" width="130" x="920" y="134" />
					<rect height="16" rx="8" width="180" x="1380" y="190" />
				</g>
				<g className="game-drift game-hero-only">
					<g transform="translate(1010 70)">
						<path
							d="M-6 6l-44 24M-2 9l-30 36M6 6l18 34M8 0l40 8"
							stroke="var(--tf2c-satellite)"
							strokeWidth="2"
						/>
						<circle fill="var(--tf2c-satellite)" r="11" />
						<circle cx="-3" cy="-3" fill="var(--tf2c-chrome)" r="4" />
					</g>
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The buttes, their shaded faces and the canyon floor. */}
				<path d={BUTTES} fill="var(--tf2c-cliff-far)" />
				<path d={BUTTE_SHADE} fill="var(--tf2c-cliff-shade)" />
				<path d={LEDGES} fill="var(--tf2c-cliff)" />
				<path d="M0 340h1600v100H0z" fill="var(--tf2c-ground)" />
				<path d="M0 352h1600v10H0z" fill="var(--tf2c-ground-dark)" />

				{/* The four bases, the light their windows throw at night. */}
				<RedBarn />
				<BluOffice />
				<GreenLair />
				<YellowDepot />
				<g fill="var(--tf2c-lit-halo)">
					<ellipse cx="210" cy="360" rx="110" ry="10" />
					<ellipse cx="520" cy="360" rx="100" ry="10" />
					<ellipse cx="1050" cy="360" rx="90" ry="10" />
					<ellipse cx="1350" cy="360" rx="110" ry="10" />
				</g>

				{/* Roads from all four sides to the point in the middle. */}
				<path
					d="M700 440l70-74h60l70 74zM300 358h420l-20 12H300zM880 358h420v12H900z"
					fill="var(--tf2c-road)"
				/>
				<DominationPoint x={800} y={368} />

				{/* Up front: the escort's car, team crates and dark rock. */}
				<EscortCar x={420} y={428} />
				{CRATES.map(([x, y, team]) => (
					<g key={team} transform={`translate(${x} ${y})`}>
						<path d="M0 0h44v44H0z" fill={`var(--tf2c-${team})`} />
						<path
							d="M2 2h40v40H2zM2 2l40 40"
							fill="none"
							stroke={`var(--tf2c-${team}-dark)`}
							strokeWidth="4"
						/>
					</g>
				))}
				<path
					d="M0 440v-34l60-14 80 10 50 38zM1600 440v-44l-70-10-60 18-30 36z"
					fill="var(--tf2c-front)"
				/>
			</svg>
		</>
	);
}
