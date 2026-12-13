/**
 * The backdrop of the Natural Selection 2 page: an original flat illustration
 * of a station hangar split by the fight for it. The left half is held and
 * clean, with cyan strip lights, a catwalk, supply crates, a sentry and a
 * power node; the right half is overgrown with alien growth, tendrils and
 * glowing cysts around a swelling hive mass. A heavy blast door stands in the
 * middle. Colours are CSS variables (`--ns-*` in themes/ns2.css): the hangar
 * under work lights by day, and in emergency dark at night.
 */

import { BlastDoor, Crates, Cyst, PowerNode, Sentry } from "./ns2-parts";

const STARS = Array.from({ length: 30 }, (_, index) => {
	const x = 920 + ((index * 157) % 600);
	const y = 50 + ((index * 37) % 96);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** The ribs and panel seams of the hangar wall. */
const RIBS = Array.from({ length: 20 }, (_, index) => {
	const x = 40 + index * 80;
	return `M${x} 344V${x < 560 || x > 1060 ? 210 : 110}`;
}).join("");

/** Catwalk railing: posts and two bars. */
const RAIL = `${Array.from({ length: 11 }, (_, index) => `M${70 + index * 48} 262v-26`).join("")}M70 236h480M70 248h480`;

const FLOOR_SEAMS =
	"M0 372h560M0 404h560M80 344v60M200 344v60M320 344v60M440 344v60";

export function Ns2Scene() {
	return (
		<>
			{/* A long viewport to space in the upper hull, right of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d="M900 36h640v120H900z" fill="var(--ns-glass)" />
				<path d={STARS} fill="var(--ns-star)" />
				<path
					d="M1336 156A190 190 0 0 1 1540 100V156z"
					fill="var(--ns-planet)"
				/>
				<path
					d="M900 36h640v120H900zM1060 36v120M1220 36v120M1380 36v120"
					fill="none"
					stroke="var(--ns-frame)"
					strokeWidth="10"
				/>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The hangar wall, rising to a high bay over the door. */}
				<path
					d="M0 344V214l520-18 80-100h400l80 100 520-16v164z"
					fill="var(--ns-wall-far)"
				/>
				<path d={RIBS} stroke="var(--ns-wall-rib)" strokeWidth="10" />
				<path
					d="M600 96h400v16H600zM0 214l520-18v12L0 226zM1080 196l520-16v12l-520 16z"
					fill="var(--ns-wall-dark)"
				/>

				{/* The held side: strip lights, catwalk, node, sentry and crates. */}
				<path
					d="M90 222h120v6H90zM300 216h120v6H300zM620 128h80v6h-80z"
					fill="var(--ns-cyan)"
				/>
				<path d="M60 262h500v12H60z" fill="var(--ns-wall-light)" />
				<path
					d="M90 274l20 70M250 274l-20 70M420 274l20 70"
					stroke="var(--ns-rail)"
					strokeWidth="6"
				/>
				<path d={RAIL} fill="none" stroke="var(--ns-rail)" strokeWidth="4" />
				<Crates x={110} y={344} />
				<Sentry x={300} y={344} />
				<PowerNode x={540} y={344} />

				{/* The blast door. */}
				<BlastDoor x={670} />

				{/* The overgrown side: growth over the wall, tendrils and cysts. */}
				<path
					d="M930 344V230q20-30 10-70 30-20 40-60 40 10 70 60 40-20 80 10 50-30 90 0 40-26 90 6 60-20 100 20 50-10 80 20 60-10 110 20v108z"
					fill="var(--ns-creep)"
				/>
				<path
					d="M930 160q40 20 60 70M1000 120q20 60-10 120M1080 170q30 40 80 30M1260 190q-20 50 30 90M1400 200q30 30 20 80"
					fill="none"
					stroke="var(--ns-creep-dark)"
					strokeLinecap="round"
					strokeWidth="9"
				/>

				{/* The hive mass swelling up at the far right. */}
				<path
					d="M1330 344q-20-90 30-150 40-40 90-30 60 10 80 70 30 60 0 110z"
					fill="var(--ns-creep-light)"
				/>
				<path
					d="M1370 330q-10-70 30-120M1430 330q0-80 20-150M1490 330q20-60 0-120"
					fill="none"
					stroke="var(--ns-creep-dark)"
					strokeLinecap="round"
					strokeWidth="7"
				/>
				<g className="game-pulse">
					<Cyst r={10} x={1400} y={250} />
					<Cyst r={8} x={1470} y={220} />
					<Cyst r={9} x={1040} y={250} />
				</g>
				<Cyst r={12} x={1160} y={344} />
				<Cyst r={8} x={1270} y={300} />
				<Cyst r={7} x={960} y={200} />

				{/* The floor: clean deck plates on the left, growth on the right. */}
				<path d="M0 344h1600v96H0z" fill="var(--ns-floor)" />
				<path d={FLOOR_SEAMS} stroke="var(--ns-floor-line)" strokeWidth="3" />
				<path d="M600 344h400v10H600z" fill="var(--ns-hazard)" />
				<path
					d="M920 440V352q40-18 80-4 50-20 100 0 60-16 110 4 50-14 100 0 60-18 120 2 60-14 120 6 80-12 150 4v80z"
					fill="var(--ns-creep)"
				/>
				<path
					d="M960 380q40-10 70 8M1100 396q50-14 90 6M1290 378q40-10 70 10M1450 392q40-14 80 4"
					fill="none"
					stroke="var(--ns-creep-dark)"
					strokeLinecap="round"
					strokeWidth="6"
				/>

				{/* Up front: a run of pipes on the held side, a growth mound on the other. */}
				<path d="M0 440v-34h640v34z" fill="var(--ns-front)" />
				<path d="M0 396h620v10H0zM0 412h600v8H0z" fill="var(--ns-pipe)" />
				<path
					d="M120 392h20v30h-20zM380 392h20v30h-20z"
					fill="var(--ns-front)"
				/>
				<path
					d="M1000 440q20-40 90-40 40-30 110-10 70-20 130 10 80-10 120 20 60-10 150 20z"
					fill="var(--ns-front)"
				/>
				<Cyst r={9} x={1210} y={398} />
			</svg>
		</>
	);
}
