import {
	DeadTree,
	Farmhouse,
	Hulk,
	Minibike,
	SPIKES,
	Wire,
} from "./7dtd-parts";

/**
 * The backdrop of the 7 Days to Die page: an original flat illustration of a
 * fortified farmhouse on a rise, the night the horde comes. One huge blood
 * moon stands right behind it; the house has boarded windows, a block wall
 * with a steel gate and a watch platform on stilts, and rows of sharpened
 * stakes and wire run down the slope. A ruined town and burnt pines lie on
 * the plain, vultures circle, dead trees and a burnt-out car stand up front.
 * Colours are CSS variables (`--sdtd-*` in themes/7dtd.css): a scorched,
 * dusty afternoon, and the red night of the seventh day.
 */

const STARS = Array.from({ length: 40 }, (_, index) => {
	const x = 600 + ((index * 151) % 1000);
	const y = 8 + ((index * 71) % 170);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const BIRD = "M-18 0q6-8 12-4l6 2 6-2q6-4 12 4-8-3-12 0l-6 4-6-4q-4-3-12 0z";
const BIRDS: [number, number, number][] = [
	[1120, 60, 1],
	[1190, 40, 0.8],
	[1240, 84, 0.7],
];

const HILLS =
	"M0 300L120 286L240 292L360 276L480 288L600 270L760 284L900 266L1040 280L1180 262L1320 278L1460 258L1600 272V340H0z";
const TOWN =
	"M90 300v-34h40v-14h20v14h30v-24l20-10v34h40v34zM300 300v-40h24v-12h30v26l14 6v20zM420 300v-28h60v28z";
const MAST = "M1380 300l10-90h4l10 90zM1386 240h22M1384 270h26";
const PINES = Array.from({ length: 14 }, (_, index) => {
	const x = 980 + index * 44 + ((index * 13) % 17);
	const h = 20 + ((index * 7) % 14);
	return `M${x} 312l8-${h}l8 ${h}zM${x + 7} 312v-${h + 8}h2v${h + 8}z`;
}).join("");
const RISE =
	"M0 440V372Q300 352 520 322Q640 302 800 300Q960 302 1080 322Q1300 352 1600 372V440z";
const SLOPE =
	"M0 440V404Q400 384 620 352Q720 338 800 338Q880 338 980 352Q1200 384 1600 404V440z";

export function SevenDaysScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--sdtd-star)" />
				<g fill="var(--sdtd-cloud)">
					<rect height="16" rx="8" width="260" x="1240" y="130" />
					<rect height="12" rx="6" width="180" x="660" y="60" />
				</g>
				<g className="game-drift" fill="var(--sdtd-bird)">
					{BIRDS.map(([x, y, scale]) => (
						<path
							d={BIRD}
							key={x}
							transform={`translate(${x} ${y}) scale(${scale})`}
						/>
					))}
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* One huge moon right over the house: blood red at night. */}
				<circle
					className="game-pulse"
					cx="800"
					cy="128"
					fill="var(--sdtd-halo)"
					r="118"
				/>
				<circle cx="800" cy="128" fill="var(--sdtd-moon)" r="86" />
				<path
					d="M760 96a14 14 0 1 0 1 0zM832 150a20 20 0 1 0 1 0zM790 176a9 9 0 1 0 1 0z"
					fill="var(--sdtd-moon-mark)"
				/>

				{/* The plain: far hills, a ruined town, a mast and burnt pines. */}
				<path d={HILLS} fill="var(--sdtd-hill-far)" />
				<path d={TOWN} fill="var(--sdtd-town)" />
				<path
					d="M110 280h8v8h-8zM196 278h8v8h-8zM320 272h8v8h-8z"
					fill="var(--sdtd-window)"
				/>
				<path
					d={MAST}
					fill="none"
					stroke="var(--sdtd-town)"
					strokeWidth="3"
				/>
				<rect fill="var(--sdtd-plain)" height="60" width="1600" y="304" />
				<path d={PINES} fill="var(--sdtd-pine)" />

				{/* The rise, the house on it and the defences down the slope. */}
				<path d={RISE} fill="var(--sdtd-ground)" />
				<Farmhouse />
				<Minibike />
				<g className="game-drift" fill="var(--sdtd-smoke)">
					<circle cx="866" cy="136" r="10" />
					<circle cx="878" cy="112" r="14" />
					<circle cx="896" cy="88" r="16" />
				</g>
				<path d={SLOPE} fill="var(--sdtd-ground-light)" />
				<path d={SPIKES} fill="var(--sdtd-wood)" />
				<Wire />

				{/* Up front: a dirt track, dead trees and the burnt car. */}
				<path
					d="M0 440v-12q400-14 800-4t800 2v14z"
					fill="var(--sdtd-dirt)"
				/>
				<DeadTree flip={false} x={120} />
				<DeadTree flip x={1500} />
				<Hulk />
				<path
					d="M380 440v-60h6v60zM360 384h46v18h-46z"
					fill="var(--sdtd-wood-dark)"
				/>
			</svg>
		</>
	);
}
