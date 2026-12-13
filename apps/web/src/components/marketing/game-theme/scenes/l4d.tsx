import { HospitalRoof } from "./l4d-parts";

/**
 * The backdrop of the Left 4 Dead page: an original flat illustration of the
 * roof of a city hospital, the last stop before rescue. Beyond the parapet a
 * dead metropolis stretches to the horizon under a sickly green haze, with a
 * fire burning somewhere downtown; a helicopter is coming in. On the roof: the
 * helipad, a searchlight sweeping the sky, the stair housing, a water tank on
 * legs and a radio mast. Colours are CSS variables (`--l4d-*` in
 * themes/l4d.css): an overcast green afternoon, and a night with the city's
 * last windows lit.
 */

const STARS = Array.from({ length: 44 }, (_, index) => {
	const x = (index * 173) % 1600;
	const y = 8 + ((index * 61) % 150);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** Far towers as [x, width, top]; the left ones stay low, under the title. */
const FAR: [number, number, number][] = [
	[0, 70, 236],
	[60, 46, 224],
	[120, 80, 240],
	[210, 54, 218],
	[280, 90, 232],
	[380, 40, 212],
	[430, 74, 226],
	[520, 60, 196],
	[590, 86, 214],
	[690, 44, 176],
	[740, 70, 204],
	[820, 52, 160],
	[880, 96, 198],
	[990, 48, 150],
	[1050, 80, 188],
	[1140, 58, 132],
	[1210, 90, 182],
	[1310, 44, 146],
	[1360, 84, 196],
	[1450, 60, 168],
	[1520, 80, 204],
];
const FAR_PATH = FAR.map(([x, w, top]) => `M${x} 330V${top}h${w}V330z`).join(
	""
);
const SPIRES = "M1162 132v-34h4v34zM1008 150v-22h3v22zM840 160v-18h3v18z";

/** Nearer blocks as [x, width, top], each with a grid of windows. */
const MID: [number, number, number][] = [
	[0, 120, 262],
	[130, 96, 250],
	[236, 130, 268],
	[380, 110, 244],
	[500, 150, 256],
	[660, 90, 230],
	[760, 140, 252],
	[910, 100, 222],
	[1020, 130, 248],
	[1160, 110, 236],
	[1280, 150, 258],
	[1440, 160, 242],
];
const MID_PATH = MID.map(([x, w, top]) => `M${x} 330V${top}h${w}V330z`).join(
	""
);

/** A sparse grid of windows on a block; `lit` picks which ones glow. */
function windows(lit: boolean) {
	let d = "";
	for (const [x, w, top] of MID) {
		for (let y = top + 10; y < 316; y += 14) {
			for (let wx = x + 8; wx < x + w - 10; wx += 13) {
				const on = (wx * 7 + y * 3) % 11 < 2;
				if (on === lit) {
					d += `M${wx} ${y}h6v7h-6z`;
				}
			}
		}
	}
	return d;
}
const WINDOWS_DARK = windows(false);
const WINDOWS_LIT = windows(true);

const HELI =
	"M-30 0q4-12 22-12h18l10 8h30v5l-30 4q-4 7-14 7h-24q-12 0-12-12zM-4-16h8v4h-8zM-40-18h80v2h-80zM-14 12l-4 6h30l-2-6";

/** Haze, stars, drifting smoke and the incoming helicopter. */
function Sky() {
	return (
		<svg
			aria-hidden
			className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
			preserveAspectRatio="xMidYMin slice"
			viewBox="0 0 1600 440"
		>
			<path d={STARS} fill="var(--l4d-star)" />
			<g fill="var(--l4d-cloud)">
				<rect height="18" rx="9" width="320" x="700" y="70" />
				<rect height="14" rx="7" width="200" x="780" y="56" />
				<rect height="16" rx="8" width="260" x="1260" y="150" />
				<rect height="12" rx="6" width="180" x="1100" y="34" />
			</g>
			<g className="game-drift">
				<g fill="var(--l4d-heli)" transform="translate(1330 104) scale(1.1)">
					<path d={HELI} />
					<circle cx="40" cy="1" fill="var(--l4d-beacon)" r="2.5" />
				</g>
			</g>
		</svg>
	);
}

export function L4dScene() {
	return (
		<>
			<Sky />
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* A pale moon behind green haze over the skyline. */}
				<circle cx="1220" cy="104" fill="var(--l4d-halo)" r="84" />
				<circle cx="1220" cy="104" fill="var(--l4d-moon)" r="34" />
				<path
					d="M1206 90a6 6 0 1 0 1 0zM1232 114a9 9 0 1 0 1 0z"
					fill="var(--l4d-moon-mark)"
				/>

				{/* The searchlight beam, behind the city so it only shows in the sky. */}
				<g transform="translate(1000 246)">
					<g className="game-sweep">
						<path d="M0 0L760-60V60z" fill="var(--l4d-beam)" />
					</g>
				</g>

				<g transform="translate(0 -44)">
					<path d={FAR_PATH} fill="var(--l4d-city-far)" />
					<path d={SPIRES} fill="var(--l4d-city-far)" />
					<ellipse cx="800" cy="300" fill="var(--l4d-haze)" rx="900" ry="60" />

					{/* Smoke rising from a fire downtown. */}
					<ellipse
						cx="300"
						cy="268"
						fill="var(--l4d-fire-glow)"
						rx="120"
						ry="40"
					/>
					<path
						d="M290 262q-18-30 4-56t-6-60q34 18 22 58t12 58z"
						fill="var(--l4d-smoke)"
					/>

					<path d={MID_PATH} fill="var(--l4d-city)" />
					<path d={WINDOWS_DARK} fill="var(--l4d-window-off)" />
					<path d={WINDOWS_LIT} fill="var(--l4d-window)" />
					<path
						d="M690 230v-26h4v26zM940 222v-30h3v30zM1194 236v-20h3v20z"
						fill="var(--l4d-city)"
					/>
					<path
						d="M262 268l20-12 24 12zM530 256l10-18h40l10 18z"
						fill="var(--l4d-city)"
					/>
				</g>

				<HospitalRoof />
			</svg>
		</>
	);
}
