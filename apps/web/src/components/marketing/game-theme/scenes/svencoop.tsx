/**
 * The backdrop of the Sven Co-op page: an original flat illustration of a
 * lab yard on a bright day, the start of a co-op run. The big blast door of
 * the lab stands open on a lit corridor, a scaffold tower with a ladder and a
 * freight lift lead up to the roof, and supply crates are stacked for the team
 * to climb. Colours are CSS variables (`--svencoop-*` in themes/svencoop.css):
 * a clear blue day, and a deep blue evening with the lights on.
 */

import { Crate, Lift, Scaffold } from "./svencoop-parts";

const STARS = Array.from({ length: 40 }, (_, index) => {
	const x = (index * 191 + 47) % 1600;
	const y = 12 + ((index * 61) % 200);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** Round clouds: x, y and size. */
const CLOUDS: [number, number, number][] = [
	[760, 120, 1],
	[1100, 78, 1.3],
	[1400, 140, 0.9],
];
const CLOUD_PATH = CLOUDS.map(([x, y, scale]) => {
	const u = (size: number) => Math.round(size * scale);
	return `M${x} ${y}h${u(120)}a${u(22)} ${u(22)} 0 0 0-${u(30)}-${u(28)}a${u(30)} ${u(30)} 0 0 0-${u(56)}-${u(8)}a${u(24)} ${u(24)} 0 0 0-${u(34)} ${u(36)}z`;
}).join("");

/** Hazard chevrons along the top of the door frame. */
const CHEVRONS = Array.from(
	{ length: 14 },
	(_, index) => `M${730 + index * 16} 238l8-12h8l-8 12z`
).join("");

/** Painted lane dashes across the yard. */
const LANE = Array.from(
	{ length: 20 },
	(_, index) => `M${index * 80 + 10} 372h44v4h-44z`
).join("");

/** Stacks of crates: x, y and size. */
const CRATES: [number, number, number][] = [
	[300, 316, 36],
	[336, 316, 36],
	[318, 280, 36],
	[580, 322, 30],
	[610, 322, 30],
	[962, 324, 28],
	[1090, 316, 36],
];

const LAMPS = [740, 940];

export function SvencoopScene() {
	return (
		<>
			{/* Round clouds by day, stars in the evening. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--svencoop-star)" />
				<g className="game-drift">
					<path d={CLOUD_PATH} fill="var(--svencoop-cloud)" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<g className="game-hero-only">
					<circle cx="1470" cy="88" fill="var(--svencoop-halo)" r="76" />
					<circle cx="1470" cy="88" fill="var(--svencoop-sun)" r="34" />
				</g>

				{/* Green hills and the far lab blocks. */}
				<path
					d="M0 320V286q200-40 400-10t400-6 400-20 400 10v60z"
					fill="var(--svencoop-far)"
				/>
				<path
					d="M40 320v-36h120v36zM180 320v-24h80v24zM1300 320v-50h90v50zM1400 320v-30h120v30zM1530 320v-60h50v60z"
					fill="var(--svencoop-far-dark)"
				/>

				{/* Side buildings of the yard. */}
				<path
					d="M0 352V262h290v90zM1250 352V240h350v112z"
					fill="var(--svencoop-wall-dark)"
				/>
				<path
					d="M0 276h290v10H0zM1250 254h350v10h-350z"
					fill="var(--svencoop-band)"
				/>
				<path
					d="M24 298h40v18H24zM84 298h40v18H84zM144 298h40v18h-40zM1290 280h44v20h-44zM1356 280h44v20h-44zM1422 280h44v20h-44zM1488 280h44v20h-44z"
					fill="var(--svencoop-window)"
				/>

				{/* The lab: roof vents, a blue band and rows of windows. */}
				<path
					d="M620 170v-14h40v14zM1040 170v-20h30v20z"
					fill="var(--svencoop-wall-dark)"
				/>
				<path d="M560 352V178h560v174z" fill="var(--svencoop-wall)" />
				<path d="M550 170h580v12H550z" fill="var(--svencoop-trim)" />
				<path d="M560 196h560v12H560z" fill="var(--svencoop-band)" />
				<path
					d="M584 224h40v20h-40zM640 224h40v20h-40zM1000 224h40v20h-40zM1056 224h40v20h-40zM1000 262h96v20h-96z"
					fill="var(--svencoop-window)"
				/>

				{/* The open blast door and the lit corridor behind it. */}
				<path d="M728 226h224v126H728z" fill="var(--svencoop-stripe)" />
				<path d={CHEVRONS} fill="var(--svencoop-stripe-dark)" />
				<path d="M744 240h192v112H744z" fill="var(--svencoop-interior)" />
				<path d="M800 352l24-56h32l24 56z" fill="var(--svencoop-corridor)" />
				<path
					d="M820 252h40v4h-40zM828 272h24v3h-24zM834 286h12v2h-12z"
					fill="var(--svencoop-light)"
				/>
				<path
					d="M744 240h22v112h-22zM914 240h22v112h-22z"
					fill="var(--svencoop-door)"
				/>
				<path
					d="M766 240v112M914 240v112"
					stroke="var(--svencoop-stripe-dark)"
					strokeWidth="3"
				/>

				{/* The catwalk to the lift, the lift, and the scaffold. */}
				<path d="M1120 178h44v6h-44z" fill="var(--svencoop-lift)" />
				<Lift x={1160} />
				<Scaffold x={440} />

				{/* Warning lamps by the door and on top of the lift. */}
				<g className="game-pulse">
					{LAMPS.map((x) => (
						<g key={x}>
							<circle cx={x} cy="216" fill="var(--svencoop-lamp-halo)" r="12" />
							<circle cx={x} cy="216" fill="var(--svencoop-lamp)" r="5" />
						</g>
					))}
					<circle cx="1195" cy="140" fill="var(--svencoop-lamp-halo)" r="12" />
					<circle cx="1195" cy="140" fill="var(--svencoop-lamp)" r="5" />
				</g>

				{/* The yard: painted lanes and arrows into the lab. */}
				<path d="M0 440V352h1600v88z" fill="var(--svencoop-ground)" />
				<path d="M0 352h1600v4H0z" fill="var(--svencoop-ground-light)" />
				<path
					d={`${LANE}M816 404l24-14 24 14v10l-24-14-24 14z`}
					fill="var(--svencoop-lane)"
				/>

				{/* Supplies: crate stacks, blue cases, a fuel tank, drums. */}
				{CRATES.map(([x, y, size]) => (
					<Crate key={`${x}-${y}`} size={size} x={x} y={y} />
				))}
				<path
					d="M1000 352v-24h44v24zM1004 328v-18h36v18zM196 352v-26h48v26z"
					fill="var(--svencoop-box)"
				/>
				<path
					d="M1000 336h44v4h-44zM196 336h48v4h-48z"
					fill="var(--svencoop-box-dark)"
				/>
				<path d="M1460 352v-70q40-14 80 0v70z" fill="var(--svencoop-tank)" />
				<path
					d="M1500 352v-77q22 2 40 7v70z"
					fill="var(--svencoop-tank-dark)"
				/>
				<path
					d="M1290 352v-30h22v30zM1318 352v-30h22v30z"
					fill="var(--svencoop-drum)"
				/>

				{/* Up front: the kerb and two road barriers. */}
				<path
					d="M0 440V420h1600v20zM60 420v-26l10-8h80l10 8v26zM1380 420v-26l10-8h80l10 8v26z"
					fill="var(--svencoop-front)"
				/>
				<path
					d="M66 400h88v6H66zM1386 400h88v6h-88z"
					fill="var(--svencoop-stripe)"
				/>
			</svg>
		</>
	);
}
