import { Airdrop, Bale, Barn, BoxPine, Pickup, Silo } from "./unturned-parts";

/**
 * The backdrop of the Unturned page: an original flat illustration of a
 * farm in low-poly facets. A red barn and a silo stand in the fields with
 * hay bales and a boxy pickup; box pines ring the farm, faceted mountains
 * rise behind, flat box clouds drift and an airdrop crate floats down on its
 * parachute. Colours are CSS variables (`--unt-*` in themes/unturned.css):
 * a fresh green morning, and a moonlit night with the loft and headlamps lit.
 */

const STARS = Array.from({ length: 36 }, (_, index) => {
	const x = 620 + ((index * 163) % 980);
	const y = 10 + ((index * 59) % 150);
	return `M${x} ${y}h3v3h-3z`;
}).join("");

/** Flat box clouds as [x, y, width]. */
const CLOUDS: [number, number, number][] = [
	[700, 70, 150],
	[1040, 40, 110],
	[1300, 110, 170],
];

/** Mountain facets: a lit and a shaded half per peak, as [x, top, half]. */
const PEAKS: [number, number, number][] = [
	[120, 240, 150],
	[380, 226, 170],
	[640, 186, 190],
	[960, 170, 210],
	[1260, 200, 180],
	[1500, 220, 150],
];
const PEAKS_LIT = PEAKS.map(
	([x, top, half]) => `M${x - half} 300L${x} ${top}L${x + 20} 300z`
).join("");
const PEAKS_SHADE = PEAKS.map(
	([x, top, half]) => `M${x} ${top}L${x + half} 300H${x + 20}z`
).join("");
const SNOW = PEAKS.filter(([, top]) => top < 210)
	.map(
		([x, top]) =>
			`M${x - 24} ${top + 30}L${x} ${top}L${x + 24} ${top + 30}l-12 6-12-8-12 8z`
	)
	.join("");

const ROWS = Array.from(
	{ length: 6 },
	(_, index) => `M0 ${344 + index * 6}H1600`
).join("");
const FENCE = Array.from(
	{ length: 22 },
	(_, index) => `M${20 + index * 30} 410v-30h6v30z`
).join("");
const FAR_PINES: [number, number, number][] = [
	[60, 318, 0.9],
	[110, 322, 1],
	[170, 316, 0.8],
	[230, 320, 1.1],
	[1210, 318, 1],
	[1260, 322, 1.2],
	[1320, 316, 0.9],
	[1380, 322, 1.1],
	[1440, 318, 1],
	[1500, 320, 1.2],
	[1556, 316, 0.9],
];

export function UnturnedScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--unt-star)" />
				{CLOUDS.map(([x, y, w]) => (
					<g key={x}>
						<path d={`M${x} ${y}h${w}v24H${x}z`} fill="var(--unt-cloud)" />
						<path
							d={`M${x + 20} ${y - 16}h${w * 0.5}v16H${x + 20}z`}
							fill="var(--unt-cloud)"
						/>
						<path
							d={`M${x} ${y + 24}h${w}v8H${x}z`}
							fill="var(--unt-cloud-shade)"
						/>
					</g>
				))}
				<g className="game-drift">
					<g transform="translate(1180 70)">
						<Airdrop />
					</g>
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* A faceted sun, or the moon. */}
				<path
					d="M1340 96l26-26h36l26 26v36l-26 26h-36l-26-26z"
					fill="var(--unt-halo)"
				/>
				<path
					d="M1362 102l14-14h20l14 14v20l-14 14h-20l-14-14z"
					fill="var(--unt-sun)"
				/>

				{/* Low-poly mountains, then a line of box pines. */}
				<path d={PEAKS_LIT} fill="var(--unt-peak)" />
				<path d={PEAKS_SHADE} fill="var(--unt-peak-shade)" />
				<path d={SNOW} fill="var(--unt-snow)" />
				<path d="M0 300h1600v40H0z" fill="var(--unt-meadow-far)" />
				{FAR_PINES.map(([x, y, s]) => (
					<BoxPine key={x} s={s} x={x} y={y} />
				))}

				{/* The fields: crop rows, the barn, the silo, bales and the pickup. */}
				<path d="M0 330h1600v110H0z" fill="var(--unt-meadow)" />
				<path d={ROWS} stroke="var(--unt-crop)" strokeWidth="3" />
				<Barn />
				<Silo />
				<Bale x={560} y={340} />
				<Bale x={590} y={346} />
				<Bale x={574} y={318} />
				<Pickup />
				<BoxPine s={1.6} x={1180} y={346} />
				<BoxPine s={1.3} x={470} y={344} />

				{/* A dirt road and the fence along it. */}
				<path
					d="M0 386q400-10 800-4t800 0v28q-400-8-800-2T0 412z"
					fill="var(--unt-road)"
				/>
				<path d={FENCE} fill="var(--unt-fence)" />
				<path
					d="M20 386h660M20 398h660"
					stroke="var(--unt-fence)"
					strokeWidth="5"
				/>

				{/* Up front: grass, a crate and a mailbox, two big pines. */}
				<path d="M0 440v-24q800-10 1600 0v24z" fill="var(--unt-grass)" />
				<path d="M960 432v-34h34v34z" fill="var(--unt-crate)" />
				<path d="M994 432v-34l10-6v34z" fill="var(--unt-crate-band)" />
				<path d="M960 398l10-6h34l-10 6z" fill="var(--unt-hay-top)" />
				<path
					d="M760 436v-40h5v40zM748 384h30v16h-30z"
					fill="var(--unt-fence)"
				/>
				<path d="M778 384h6v16h-6z" fill="var(--unt-car)" />
				<BoxPine s={2.4} x={60} y={440} />
				<BoxPine s={2.8} x={1540} y={440} />
			</svg>
		</>
	);
}
