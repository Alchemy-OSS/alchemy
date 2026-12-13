/**
 * The backdrop of the Half-Life Deathmatch page: an original flat illustration
 * in the faceted, low-polygon look of 1998. A missile compound sits in a desert
 * pit: a concrete bunker with a striped blast door and suit chargers on its
 * face, a vent stack, a radar mast and a warning lamp behind it, watchtowers
 * on the outer wall, two jets small in the sky, floodlights, supply crates,
 * drums and sandbags in the yard, and wire fence up front. Colours are CSS
 * variables (`--hldm-*` in themes/hldm.css): a hot, hazy desert day, and a
 * violet night when the floodlights and slits come on.
 */

/** Faceted stars: small diamonds, in a repeatable pattern. */
const STARS = Array.from({ length: 60 }, (_, index) => {
	const x = (index * 211 + 37) % 1600;
	const y = 10 + ((index * 83) % 230);
	const r = index % 5 === 0 ? 2.4 : 1.4;
	return `M${x} ${y - r}l${r} ${r}-${r} ${r}-${r}-${r}z`;
}).join("");

/** A twelve-sided sun, low-polygon like the game. */
const SUN = `M${Array.from({ length: 12 }, (_, index) => {
	const angle = (index * Math.PI) / 6;
	return `${Math.round(1220 + 70 * Math.cos(angle))} ${Math.round(214 + 70 * Math.sin(angle))}`;
}).join("L")}z`;

/** A small jet flying right, drawn from its tail as relative moves. */
const JET =
	"m0-2h30l8 2-8 2h-30zm12 0l-6-9h4l10 9zm0 4l-6 9h4l10-9zm-12-4l-3-5h3l3 5z";

/** The radar mast on the bunker roof, braced in crosses. */
const MAST_X = 930;
const MAST_BRACES = Array.from({ length: 4 }, (_, index) => {
	const low = 232 - index * 32;
	const high = low - 32;
	return `M${MAST_X - 12} ${low}L${MAST_X + 12} ${high}M${MAST_X + 12} ${low}L${MAST_X - 12} ${high}M${MAST_X - 12} ${high}h24`;
}).join("");

/** Chain-link mesh between two posts. */
function mesh(left: number, right: number, top: number, bottom: number) {
	const height = bottom - top;
	return Array.from({ length: Math.floor((right - left) / 12) }, (_, index) => {
		const x = left + index * 12;
		return `M${x} ${bottom}l${height}-${height}M${x + height} ${bottom}l-${height}-${height}`;
	}).join("");
}
const FENCE_LEFT = mesh(0, 300, 356, 404);
const FENCE_RIGHT = mesh(1290, 1560, 356, 404);

const BAG = "q0-11 9-11h18q9 0 9 11z";
const BAGS = [
	[0, 0],
	[36, 0],
	[72, 0],
	[108, 0],
	[18, -11],
	[54, -11],
	[90, -11],
]
	.map(([x, y]) => `M${x} ${y}${BAG}`)
	.join("");

/** Chevrons over the blast door, and its two jambs. */
const DOOR_STRIPES = `${Array.from(
	{ length: 7 },
	(_, index) => `M${748 + index * 16} 292l8-12h8l-8 12z`
).join("")}M740 292h8v72h-8zM852 292h8v72h-8z`;

/** A watchtower on the outer wall, its cabin lit at night. */
function Tower({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} 300)`}>
			<path
				d="M-20 0l6-58M20 0l-6-58M-17-20h34M-15-40h30M-17-20l32-20M17-20l-32-20"
				fill="none"
				stroke="var(--hldm-mast)"
				strokeWidth="3"
			/>
			<path
				d="M-26-58h52v-26h-52zM-30-84l30-14 30 14z"
				fill="var(--hldm-wall-dark)"
			/>
			<rect
				fill="var(--hldm-window-halo)"
				height="22"
				width="50"
				x="-25"
				y="-82"
			/>
			<rect fill="var(--hldm-window)" height="8" width="36" x="-18" y="-76" />
		</g>
	);
}

/** A floodlight on a pole, its beam thrown towards the bunker. */
function Flood({ flip, x }: { flip?: boolean; x: number }) {
	return (
		<g transform={`translate(${x} 362) scale(${flip ? -1 : 1} 1)`}>
			<path d="M-8-116h16L130 0H-30z" fill="var(--hldm-beam)" />
			<rect fill="var(--hldm-mast)" height="124" width="5" x="-2.5" y="-122" />
			<path d="M-14-130h28v12h-28z" fill="var(--hldm-mast)" />
			<rect fill="var(--hldm-lamp)" height="4" width="24" x="-12" y="-120" />
		</g>
	);
}

/** A wooden supply crate, braced corner to corner. */
function Crate({ scale = 1, x, y }: { scale?: number; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<rect fill="var(--hldm-crate)" height="32" width="32" y="-32" />
			<path d="M0-32h6v32H0z" fill="var(--hldm-crate-dark)" />
			<path
				d="M3-29h26v26H3zM5-5l22-22"
				fill="none"
				stroke="var(--hldm-crate-dark)"
				strokeWidth="2.5"
			/>
			<rect fill="var(--hldm-crate-light)" height="3" width="32" y="-32" />
		</g>
	);
}

/** An oil drum with a hazard band. */
function Drum({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect fill="var(--hldm-drum)" height="30" width="22" x="-11" y="-30" />
			<path d="M-11-30h7v30h-7z" fill="var(--hldm-drum-dark)" />
			<rect fill="var(--hldm-stripe)" height="6" width="22" x="-11" y="-20" />
			<ellipse cx="0" cy="-30" fill="var(--hldm-drum-dark)" rx="11" ry="2.5" />
		</g>
	);
}

/** A light slit in concrete, with a halo at night. */
function Slit({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect
				fill="var(--hldm-window-halo)"
				height="22"
				rx="6"
				width="42"
				x="-21"
				y="-11"
			/>
			<path d="M-14-5h28v10h-28z" fill="var(--hldm-hollow)" />
			<path d="M-11-2h22v4h-22z" fill="var(--hldm-window)" />
		</g>
	);
}

/** A wall charger: a cabinet with a glowing gauge. */
function Charger({ fill, x }: { fill: string; x: number }) {
	return (
		<g transform={`translate(${x} 316)`}>
			<path d="M-18-6h36v46h-36z" fill="var(--hldm-charger-halo)" />
			<rect fill="var(--hldm-charger)" height="34" width="24" x="-12" />
			<rect fill="var(--hldm-hollow)" height="22" width="8" x="-4" y="6" />
			<rect fill={fill} height="16" width="4" x="-2" y="12" />
		</g>
	);
}

export function HldmScene() {
	return (
		<>
			{/* Stars and long streaks of dusk cloud, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--hldm-star)" />
				<path
					d="M980 92l60-8h180l-40 8zM1310 150l40-6h150l-30 6zM860 196l30-5h110l-24 5z"
					fill="var(--hldm-cloud)"
				/>
				{/* Two jets, small and high, with their contrails. */}
				<path
					d="M860 70h146M900 100h132"
					stroke="var(--hldm-trail)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<path d={`M1010 70${JET}M1036 100${JET}`} fill="var(--hldm-jet)" />
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The low sun or the moon, and bars of cloud across it. */}
				<g className="game-hero-only">
					<circle cx="1220" cy="214" fill="var(--hldm-halo)" r="116" />
					<path d={SUN} fill="var(--hldm-sun)" />
					<path
						d="M1188 180l18-10 12 14-16 8zM1236 236l14-6 8 12-14 4zM1246 184l10-4 4 8-10 2z"
						fill="var(--hldm-moon-mark)"
					/>
				</g>
				<path
					d="M1060 236l50-7h220l-30 7zM1130 252l30-4h150l-20 4zM300 226l40-6h170l-30 6z"
					fill="var(--hldm-cloud)"
				/>

				{/* Mesas around the pit, faceted, with the lit faces towards the sun. */}
				<path
					d="M0 300V238l70-22 60 14 50-34 80 8 40 30 110-6 70 20 90-16 60 10 80-30 90 4 50 26 100-8 70 18 90-22 80 6 60-24 90 12 70 20L1600 236V300z"
					fill="var(--hldm-ridge)"
				/>
				<path
					d="M180 196l80 8 40 30-70-12zM710 210l80-30 90 4-60 14zM1250 214l60-24 90 12-80 6zM1020 236l70 18-60-4z"
					fill="var(--hldm-ridge-lit)"
				/>
				<path
					d="M0 304V270l90-10 80 12 120-14 110 16 130-8 120 12 140-10 130 10 150-14 120 12 140-8 120 10 150-12V304z"
					fill="var(--hldm-ridge-near)"
				/>

				{/* The outer wall of the compound, and its watchtowers. */}
				<path d="M0 330V296h1600v34z" fill="var(--hldm-wall)" />
				<path d="M0 296h1600v6H0z" fill="var(--hldm-wall-lit)" />
				<path
					d="M120 302v28M260 302v28M400 302v28M1200 302v28M1340 302v28M1480 302v28"
					stroke="var(--hldm-wall-dark)"
					strokeWidth="3"
				/>
				<Tower x={220} />
				<Tower x={1420} />
				<path
					d="M330 314h240M1060 314h120"
					stroke="var(--hldm-mast)"
					strokeWidth="5"
				/>

				{/* The vent stack behind the bunker. */}
				<g>
					<path d="M668 156h52v86h-52z" fill="var(--hldm-concrete)" />
					<path d="M706 156h14v86h-14z" fill="var(--hldm-concrete-lit)" />
					<path
						d="M668 176h52M668 206h52"
						stroke="var(--hldm-concrete-dark)"
						strokeWidth="3"
					/>
					<path d="M662 160l32-18 32 18z" fill="var(--hldm-wall-dark)" />
					<g className="game-drift" fill="var(--hldm-smoke)">
						<circle cx="700" cy="128" r="8" />
						<circle cx="712" cy="108" r="11" />
						<circle cx="730" cy="84" r="14" />
					</g>
				</g>

				{/* The radar mast and its dish, with a light on top. */}
				<g fill="none" stroke="var(--hldm-mast)">
					<path
						d={`M${MAST_X - 12} 232V104M${MAST_X + 12} 232V104`}
						strokeWidth="3"
					/>
					<path d={MAST_BRACES} strokeWidth="1.5" />
				</g>
				<g transform={`translate(${MAST_X} 98) rotate(-22)`}>
					<path d="M-34-4q34 30 68 0z" fill="var(--hldm-dish)" />
					<path d="M0 10V-22" stroke="var(--hldm-mast)" strokeWidth="3" />
					<path d="M-10 10h20l-4 8h-12z" fill="var(--hldm-mast)" />
				</g>
				<g className="game-pulse" transform={`translate(${MAST_X + 12} 70)`}>
					<circle fill="var(--hldm-beacon-halo)" r="12" />
					<circle fill="var(--hldm-beacon)" r="4" />
				</g>

				{/* The bunker: bevelled concrete, a blast door and two chargers. */}
				<g>
					<path
						d="M590 364V266l46-34h328l46 34v98z"
						fill="var(--hldm-concrete)"
					/>
					<path d="M636 232h328l46 34H590z" fill="var(--hldm-concrete-lit)" />
					<path d="M964 232l46 34v98h-46z" fill="var(--hldm-concrete-lit)" />
					<path
						d="M590 266h420M610 304h124M866 304h124M690 266v98M910 266v98"
						stroke="var(--hldm-concrete-dark)"
						strokeWidth="2"
					/>
					<path d="M780 226h44v8h-44z" fill="var(--hldm-wall-dark)" />
					<path d="M740 280h120v84H740z" fill="var(--hldm-stripe-dark)" />
					<path d={DOOR_STRIPES} fill="var(--hldm-stripe)" />
					<path d="M748 292h104v72H748z" fill="var(--hldm-door)" />
					<path
						d="M800 292v72M760 312h28M812 312h28M760 344h28M812 344h28"
						stroke="var(--hldm-door-dark)"
						strokeWidth="3"
					/>
					<path d="M752 292h44l-8 6h-36z" fill="var(--hldm-door-dark)" />
					<Slit x={640} y={286} />
					<Slit x={960} y={286} />
					<Charger fill="var(--hldm-charge-suit)" x={710} />
					<Charger fill="var(--hldm-charge-health)" x={890} />
				</g>

				{/* The warning lamp on the roof, which turns at night. */}
				<g>
					<path d="M647 214h16v8h-16z" fill="var(--hldm-wall-dark)" />
					<g className="game-pulse">
						<circle cx="655" cy="208" fill="var(--hldm-beacon-halo)" r="16" />
						<path d="M649 214v-10l6-4 6 4v10z" fill="var(--hldm-beacon)" />
					</g>
				</g>

				{/* The yard, faceted, with lanes painted to the door. */}
				<path
					d="M0 440V354l140-4 170 8 160-6 130 8h400l140-6 160 4 170-6 130 4V440z"
					fill="var(--hldm-ground)"
				/>
				<path
					d="M600 364h400l40 40H560zM1140 352l160 4-60 26zM230 356l180-2-70 20z"
					fill="var(--hldm-ground-lit)"
				/>
				<path
					d="M760 366l-40 74M840 366l40 74M600 376h-90M1000 376h90"
					stroke="var(--hldm-line)"
					strokeWidth="5"
				/>

				<Flood x={520} />
				<Flood flip x={1090} />

				{/* Supplies: crates, drums and a sandbag wall. */}
				<Crate scale={1.3} x={440} y={384} />
				<Crate x={486} y={384} />
				<Crate x={452} y={342} />
				<Crate scale={1.2} x={1118} y={386} />
				<Crate scale={0.9} x={1160} y={386} />
				<Drum x={540} y={392} />
				<Drum x={566} y={396} />
				<Drum x={1060} y={394} />
				<g transform="translate(1190 392)">
					<path
						d={BAGS}
						fill="var(--hldm-sand)"
						stroke="var(--hldm-sand-dark)"
						strokeWidth="2"
					/>
				</g>
				<g transform="translate(260 398) scale(0.9)">
					<path
						d={BAGS}
						fill="var(--hldm-sand)"
						stroke="var(--hldm-sand-dark)"
						strokeWidth="2"
					/>
				</g>

				{/* Up front: wire fence at both sides, and broken concrete. */}
				<g>
					<path
						d={FENCE_LEFT}
						opacity="0.55"
						stroke="var(--hldm-fence)"
						strokeWidth="1.2"
					/>
					<path
						d={FENCE_RIGHT}
						opacity="0.55"
						stroke="var(--hldm-fence)"
						strokeWidth="1.2"
					/>
					<path
						d="M0 356h352M1290 356h310M10 344l12 12 12-12 12 12 12-12 12 12 12-12M1320 344l12 12 12-12 12 12 12-12 12 12 12-12"
						fill="none"
						stroke="var(--hldm-fence)"
						strokeWidth="2.5"
					/>
					<path
						d="M20 412v-72M120 412v-60M220 412v-60M340 412v-60M1300 412v-60M1420 412v-60M1560 412v-72"
						stroke="var(--hldm-fence)"
						strokeWidth="5"
					/>
				</g>
				<g fill="var(--hldm-front)">
					<path d="M0 440V410l120-6 140 6 160-8 140 6 160-4 160 6 150-6 170 4 160-6 140 6 100-4V440z" />
					<path d="M60 412l14-22 34-6 20 14 6 14zM640 410l10-14 26-4 16 10 4 8zM1380 410l18-20 30-4 22 14 6 10z" />
				</g>
				<path
					d="M660 398l-22-16M1410 392l18-22"
					stroke="var(--hldm-front)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
			</svg>
		</>
	);
}
