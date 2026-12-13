import {
	Bones,
	Crag,
	Dragon,
	Nest,
	Snag,
	Spire,
	stars,
} from "./day-of-dragons-parts";

/**
 * The backdrop of the Day of Dragons page: an original flat illustration of
 * volcanic badlands. Two dragons glide small in the sky, one across a low,
 * swollen sun, over rock spires and a smoking volcano; on a basalt ledge in
 * the middle lies a nest of eggs. Below run a dry, cracked pan with dead
 * trees, a lava river and the bones of old prey. Colours are CSS variables
 * (`--day-of-dragons-*` in themes/day-of-dragons.css): an amber, ashy dusk,
 * and a night lit red by the lava.
 */

const HIGH_STARS = stars(58, 5, 8, 430);
const LOW_STARS = stars(30, 17, 16, 220);

const FAR_SPIRES: [number, number][] = [
	[330, 0.42],
	[396, 0.5],
	[946, 0.7],
	[1012, 0.5],
	[1090, 0.8],
	[1160, 0.55],
];
const NEAR_SPIRES: [number, number][] = [
	[44, 0.9],
	[118, 0.6],
	[1494, 1.1],
	[1568, 0.8],
];

const ASH = Array.from({ length: 26 }, (_, index) => {
	const x = 1080 + ((index * 83) % 520);
	const y = 60 + ((index * 47) % 220);
	return `M${x} ${y}h3v3h-3z`;
}).join("");

export function DayOfDragonsScene() {
	return (
		<>
			{/* Stars and streaks of ash cloud, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--day-of-dragons-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--day-of-dragons-cloud)">
					<rect height="9" rx="4.5" width="260" x="960" y="96" />
					<rect height="6" rx="3" width="140" x="1040" y="112" />
					<rect height="8" rx="4" width="200" x="1330" y="60" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky: low stars, the swollen sun or moon, bars of cloud. */}
				<g fill="var(--day-of-dragons-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<circle cx="830" cy="196" fill="var(--day-of-dragons-halo)" r="132" />
				<circle cx="830" cy="196" fill="var(--day-of-dragons-sun)" r="80" />
				<g fill="var(--day-of-dragons-cloud)">
					<rect height="8" rx="4" width="240" x="610" y="232" />
					<rect height="6" rx="3" width="120" x="700" y="246" />
					<rect height="7" rx="3.5" width="180" x="920" y="214" />
				</g>

				{/* Jagged far ranges. */}
				<path
					d="M0 290v-56l40-30 24 14 40-44 30 30 36-20 44 40 50-18 40 30 60-26 50 34 60-12 70 32 66-24 60 24 70-10 64 30 74-38 60 20 70-46 50 18 60-30 50 28 70-20 40 20 60-10 40 14 60 4v74z"
					fill="var(--day-of-dragons-range-far)"
				/>
				<path
					d="M0 300v-36l70-22 50 18 60-30 70 34 80-14 60 20 90-24 80 30 100-10 70 26z"
					fill="var(--day-of-dragons-range)"
				/>

				{/* The volcano, its crater lit, smoke and ash rising. */}
				<path
					d="M1180 300l150-130h26l14 10 14-12h24l150 132z"
					fill="var(--day-of-dragons-volcano)"
				/>
				<path
					d="M1384 168h24l150 132h-90z"
					fill="var(--day-of-dragons-volcano-light)"
				/>
				<ellipse
					cx="1366"
					cy="170"
					fill="var(--day-of-dragons-lava-halo)"
					rx="70"
					ry="34"
				/>
				<path
					d="M1340 172l16 12-8 22 12 20-6 26M1384 170l-6 20 14 18-4 30"
					fill="none"
					stroke="var(--day-of-dragons-lava)"
					strokeLinecap="round"
					strokeWidth="5"
				/>
				<path d="M1332 172h70l-8 8h-54z" fill="var(--day-of-dragons-lava)" />
				<g className="game-drift" fill="var(--day-of-dragons-smoke)">
					<circle cx="1360" cy="146" r="18" />
					<circle cx="1338" cy="116" r="24" />
					<circle cx="1300" cy="84" r="30" />
					<circle cx="1250" cy="58" r="26" />
				</g>
				<path d={ASH} fill="var(--day-of-dragons-ember)" />

				{/* Two dragons, small: one across the sun, one over the volcano. */}
				<Dragon scale={0.42} x={836} y={180} />
				<Dragon flip scale={0.3} x={1150} y={112} />

				{/* Far rock spires along the valley. */}
				{FAR_SPIRES.map(([x, scale]) => (
					<Spire key={x} scale={scale} tone="far" x={x} y={318} />
				))}
				<path
					d="M0 440V312l120-10 180 8 200-6 180 4 220-2 200 6 180-8 160 4 160-6V440z"
					fill="var(--day-of-dragons-valley)"
				/>

				{/* A dry, cracked pan on the left, with dead trees. */}
				<path
					d="M0 336l120-6 160 4 120 4-60 14-180 4L0 354z"
					fill="var(--day-of-dragons-pan)"
				/>
				<path
					d="M40 340l20 6 16-4M150 344l24 4 18-6 14 4M270 340l16 6 14-4M120 350l22-4"
					fill="none"
					stroke="var(--day-of-dragons-pan-crack)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<Snag x={232} y={342} />
				<Snag flip x={346} y={340} />

				{/* The basalt crag with the nest on top. */}
				<path
					d="M600 380l20-90 14-40-8-30 16-10 40-4 26 12 12 30-6 26 20 50 12 56z"
					fill="var(--day-of-dragons-basalt)"
				/>
				<path
					d="M692 218l12 30-6 26 20 50 12 56h-46l6-60-10-40z"
					fill="var(--day-of-dragons-basalt-light)"
				/>
				<path
					d="M636 250v40M654 226v70M674 222v96M694 246v60"
					stroke="var(--day-of-dragons-basalt-dark)"
					strokeWidth="3"
				/>
				<Nest x={664} y={212} />

				{/* The lava river, winding in from the volcano. */}
				<path
					d="M1600 350q-120 6-200 20t-180 14q-120 4-210 24l-30 10h40q80-16 190-20q110-4 190-20t200-14z"
					fill="var(--day-of-dragons-lava-halo)"
				/>
				<path
					d="M1600 356q-120 4-196 18t-182 14q-118 4-206 22l-14 6h24q80-16 190-20q110-4 190-20t194-12z"
					fill="var(--day-of-dragons-lava)"
				/>
				<path
					d="M1580 362q-100 6-170 18M1300 390q-80 6-140 12"
					fill="none"
					stroke="var(--day-of-dragons-lava-core)"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* Bones of old prey, and rocks by the river. */}
				<Bones x={1010} y={384} />
				<Crag fill="var(--day-of-dragons-basalt)" x={480} y={392} />
				<Crag fill="var(--day-of-dragons-basalt)" scale={0.7} x={540} y={396} />
				<Crag
					fill="var(--day-of-dragons-basalt-light)"
					scale={1.2}
					x={1250}
					y={410}
				/>
				<path
					d="M410 396l-3-12M416 396l2-14M770 398l-2-12M776 398l3-14M860 394l-2-10M866 394l3-12"
					stroke="var(--day-of-dragons-grass)"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* Near spires at the edges. */}
				{NEAR_SPIRES.map(([x, scale]) => (
					<Spire key={x} scale={scale} tone="near" x={x} y={410} />
				))}

				{/* Up front: black rock and scrub. */}
				<g fill="var(--day-of-dragons-front)">
					<path d="M0 440V408l110-6 140 6 160-8 170 6 150-4 170 6 160-6 150 4 170-6 220 4V440z" />
					<path d="M180 410l14-24 24-8 20 14 10 18zM1340 410l16-28 30-6 20 16 8 18zM760 412l10-14 18-4 10 8 6 10z" />
				</g>
			</svg>
		</>
	);
}
