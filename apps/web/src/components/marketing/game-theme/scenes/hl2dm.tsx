/**
 * The backdrop of the Half-Life 2: Deathmatch page: an original flat
 * illustration of an occupied Eastern European city. A vast dark tower rises
 * out of the haze far off, cranes stand over the old roofs, slab walls of the
 * occupiers creep over them at the right, and a train crosses the canal on a
 * truss bridge. On the embankment, under sagging cables, stand a force-field
 * gate, a broadcast screen on a pole, a parked saloon and the loose props of a
 * physics fight: a red drum, crates, a radiator, a saw blade and a lavatory.
 * Colours are CSS variables (`--hl2dm-*` in themes/hl2dm.css): an overcast
 * day, and a night lit by orange warning lights.
 */

import {
	Barrel,
	Car,
	Crate,
	Radiator,
	SawBlade,
	StreetLamp,
	Tenement,
	Toilet,
} from "./hl2dm-parts";

const STARS = Array.from({ length: 40 }, (_, index) => {
	const x = (index * 197 + 53) % 1600;
	const y = 14 + ((index * 71) % 200);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** The far city: blocks of flats with antennas, one stepped outline. */
const FAR = `M0 340${Array.from({ length: 27 }, (_, index) => {
	const top = 336 - (64 + ((index * 53) % 9) * 9);
	return `V${top}h${52 + (index % 4) * 8}`;
}).join("")}V340z`;
const FAR_LIGHTS = Array.from({ length: 64 }, (_, index) => {
	const x = (index * 131 + 17) % 1600;
	const y = 282 + ((index * 29) % 48);
	return `M${x} ${y}h4v4h-4z`;
}).join("");
const ANTENNAS =
	"M70 268v-18M64 254h12M410 262v-22M402 246h16M1010 266v-20M1004 250h12M1380 260v-24M1372 242h16";

/** The bridge truss: posts and alternating diagonals. */
const TRUSS = Array.from({ length: 15 }, (_, index) => {
	const x = 520 + index * 38;
	const diagonal = index % 2 === 0 ? "l38-30" : "m38 0l-38-30";
	return `M${x} 296v-30M${x} 296${diagonal}`;
}).join("");

/** A tower crane: a lattice mast, a jib and a hook on its cable. */
function crane(x: number, top: number) {
	const count = Math.floor((340 - top) / 16);
	const lattice = Array.from({ length: count }, (_, index) => {
		const y = 340 - index * 16;
		return `M${x - 6} ${y}L${x + 6} ${y - 16}`;
	}).join("");
	return `M${x - 6} 340V${top}M${x + 6} 340V${top}${lattice}M${x - 60} ${top}h220M${x} ${top}v-26L${x - 60} ${top}M${x} ${top - 26}L${x + 160} ${top}M${x + 120} ${top}v64`;
}
const CRANES = `${crane(990, 150)}${crane(250, 232)}`;

/** Ripples on the canal. */
const RIPPLES = Array.from({ length: 18 }, (_, index) => {
	const x = 512 + ((index * 97) % 580);
	const y = 330 + ((index * 7) % 18);
	return `M${x} ${y}h${14 + (index % 3) * 8}`;
}).join("");

const PLASTER = "var(--hl2dm-plaster)";
const PLASTER_ALT = "var(--hl2dm-plaster-alt)";
const TENEMENTS = [
	{ cols: 7, fill: PLASTER, rows: 4, seed: 1, x: 14 },
	{ cols: 6, fill: PLASTER_ALT, rows: 3, seed: 3, x: 196 },
	{ cols: 6, fill: PLASTER, rows: 4, seed: 2, x: 356 },
	{ cols: 6, fill: PLASTER_ALT, rows: 5, seed: 4, x: 1110 },
	{ cols: 7, fill: PLASTER, rows: 4, seed: 0, x: 1272 },
	{ cols: 6, fill: PLASTER_ALT, rows: 6, seed: 2, x: 1446 },
];

const COBBLES = Array.from({ length: 30 }, (_, index) => {
	const x = (index * 173) % 1600;
	const y = 368 + ((index * 23) % 36);
	return `M${x} ${y}h18`;
}).join("");

const FIELD_RIPPLES =
	"M656 304v48M672 300v52M688 304v48M704 300v52M720 304v48M736 300v52";

export function Hl2dmScene() {
	return (
		<>
			{/* Stars and a low lid of cloud, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--hl2dm-star)" />
				<g fill="var(--hl2dm-cloud)">
					<rect height="26" rx="13" width="420" x="900" y="40" />
					<rect height="18" rx="9" width="260" x="1260" y="76" />
					<rect height="20" rx="10" width="300" x="760" y="120" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The citadel: a tapering blade of metal, banded, lit at its edges. */}
				<g>
					<path
						d="M762 340L796 46l16-38 14 12 12 26 36 294z"
						fill="var(--hl2dm-citadel)"
					/>
					<path
						d="M826 20l12 26 36 294h-38z"
						fill="var(--hl2dm-citadel-light)"
					/>
					<path
						d="M788 118h58M778 196h80M770 262h96M804 46v294M820 60v280"
						stroke="var(--hl2dm-citadel-dark)"
						strokeWidth="3"
					/>
					<g className="game-pulse" fill="var(--hl2dm-signal)">
						<path d="M794 70h4v10h-4zM786 150h4v10h-4zM778 228h4v10h-4z" />
						<path d="M842 70h4v10h-4zM852 150h4v10h-4zM862 228h4v10h-4z" />
					</g>
					<circle cx="812" cy="14" fill="var(--hl2dm-signal-halo)" r="18" />
					<circle cx="812" cy="14" fill="var(--hl2dm-signal)" r="3.5" />
				</g>
				<g fill="var(--hl2dm-haze)">
					<rect height="16" rx="8" width="420" x="620" y="160" />
					<rect height="12" rx="6" width="300" x="700" y="226" />
					<rect height="10" rx="5" width="260" x="240" y="230" />
				</g>

				{/* The far city. */}
				<path d={FAR} fill="var(--hl2dm-far)" />
				<path d={ANTENNAS} stroke="var(--hl2dm-far)" strokeWidth="2.5" />
				<path d={FAR_LIGHTS} fill="var(--hl2dm-far-light)" />

				{/* Cranes over the old town. */}
				<path
					d={CRANES}
					fill="none"
					stroke="var(--hl2dm-crane)"
					strokeWidth="3"
				/>
				<path
					d="M922 150h22v12h-22zM182 232h22v12h-22zM1104 214h12v8h-12zM364 296h12v8h-12z"
					fill="var(--hl2dm-crane)"
				/>

				{/* Slab walls of the occupiers, closing over the right of the city. */}
				<g>
					<path
						d="M1160 340V214l46-34h16l8 160zM1236 340l10-196 42-26 12 222zM1312 340l8-150 40-22 4 172zM1376 340l8-208 46-30 10 238z"
						fill="var(--hl2dm-slab)"
					/>
					<path
						d="M1222 180l8 160h-14zM1288 118l12 222h-16zM1360 168l4 172h-14zM1430 102l10 238h-18z"
						fill="var(--hl2dm-slab-light)"
					/>
					<path
						className="game-pulse"
						d="M1250 170h30v3h-30zM1324 200h28v3h-28zM1390 150h32v3h-32z"
						fill="var(--hl2dm-signal)"
					/>
				</g>

				{/* The old town: tenements in faded plaster. */}
				{TENEMENTS.map(({ cols, fill, rows, seed, x }) => (
					<Tenement
						cols={cols}
						fill={fill}
						key={x}
						rows={rows}
						seed={seed}
						x={x}
					/>
				))}

				{/* The canal between the houses, under the bridge. */}
				<path d="M502 352V324h608v28z" fill="var(--hl2dm-water)" />
				<path d="M770 324h96l-14 28h-68z" fill="var(--hl2dm-water-dark)" />
				<path d={RIPPLES} stroke="var(--hl2dm-water-light)" strokeWidth="2" />

				{/* The train on its truss bridge. */}
				<g>
					<path
						d="M548 296h24v56h-24zM1048 296h24v56h-24z"
						fill="var(--hl2dm-concrete)"
					/>
					<path
						d="M590 292v-20q0-4 4-4h90v24zM690 292v-24h96v24zM792 292v-24h96v24zM894 292v-24h70q20 0 30 14l6 10z"
						fill="var(--hl2dm-train)"
					/>
					<path
						d="M600 276h20v8h-20zM636 276h20v8h-20zM702 276h20v8h-20zM742 276h20v8h-20zM804 276h20v8h-20zM844 276h20v8h-20zM906 276h20v8h-20zM946 276h20v8h-20zM972 276h12l8 8h-20z"
						fill="var(--hl2dm-train-window)"
					/>
					<path d="M506 296h608v8H506z" fill="var(--hl2dm-iron)" />
					<path
						d={`${TRUSS}M520 266h570`}
						fill="none"
						stroke="var(--hl2dm-iron)"
						strokeWidth="3"
					/>
				</g>

				{/* The embankment, and cables strung across the street. */}
				<path d="M0 440V350h1600v90z" fill="var(--hl2dm-ground)" />
				<path d="M0 350h1600v6H0z" fill="var(--hl2dm-kerb)" />
				<path d={COBBLES} stroke="var(--hl2dm-cobble)" strokeWidth="3" />

				<StreetLamp x={380} />
				<StreetLamp flip x={1180} />
				<path
					d="M0 238q200 34 380 20M380 258q300 40 600 4M980 262q120 22 200-2M1180 260q220 30 420-8M380 270q400 70 800-6"
					fill="none"
					stroke="var(--hl2dm-cable)"
					strokeWidth="1.5"
				/>

				{/* The broadcast screen on its pole. */}
				<g>
					<path d="M972 352V290h8v62z" fill="var(--hl2dm-iron)" />
					<rect
						fill="var(--hl2dm-screen-halo)"
						height="84"
						rx="14"
						width="124"
						x="914"
						y="214"
					/>
					<path d="M924 224h104v64H924z" fill="var(--hl2dm-iron)" />
					<path d="M930 230h92v52h-92z" fill="var(--hl2dm-screen)" />
					<path
						d="M936 240h80M936 250h80M936 260h80M936 270h80"
						opacity="0.35"
						stroke="var(--hl2dm-screen-line)"
						strokeWidth="2"
					/>
					<circle cx="976" cy="254" fill="var(--hl2dm-screen-line)" r="12" />
				</g>

				{/* The force-field gate across the street. */}
				<g>
					<path d="M648 304h96v48h-96z" fill="var(--hl2dm-field)" />
					<path
						className="game-pulse"
						d={FIELD_RIPPLES}
						stroke="var(--hl2dm-field-line)"
						strokeWidth="2"
					/>
					<path
						d="M632 352v-62l8-8h8v70zM744 352v-70h8l8 8v62z"
						fill="var(--hl2dm-slab)"
					/>
					<path
						d="M640 296h4v40h-4zM748 296h4v40h-4z"
						fill="var(--hl2dm-signal)"
					/>
				</g>

				{/* The things a physics fight leaves lying about. */}
				<Barrel x={590} y={362} />
				<Crate x={470} y={366} />
				<Crate scale={0.8} x={506} y={366} />
				<Crate scale={0.85} x={478} y={338} />
				<Radiator x={790} y={372} />
				<Toilet x={1046} y={370} />
				<SawBlade x={880} y={368} />
				<Car x={1220} />

				{/* Up front: a concrete barrier, rubble and rebar. */}
				<g fill="var(--hl2dm-front)">
					<path d="M0 440V412l140-6 160 6 180-4 160 6 160-6 180 4 160-6 160 6 140-4 160 4V440z" />
					<path d="M60 414l10-30h12l6-6h88l6 6h12l10 30z" />
					<path d="M680 412l16-18 30-4 20 12 8 10zM1380 410l14-20 28-6 22 14 6 12z" />
				</g>
				<path d="M74 394h120" stroke="var(--hl2dm-stripe)" strokeWidth="5" />
				<path
					d="M706 396l-14-22M720 392l6-24M1404 392l-18-16"
					stroke="var(--hl2dm-front)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
			</svg>
		</>
	);
}
