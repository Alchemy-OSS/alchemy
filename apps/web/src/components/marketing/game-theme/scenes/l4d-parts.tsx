/**
 * The roof of the hospital in the Left 4 Dead scene: parapet, tar deck, the
 * helipad with its edge lights, the stair housing with a red steel door, a
 * water tank, a radio mast, the searchlight head, supplies by the pad and a
 * gurney up front. Colours are `--l4d-*` variables.
 */

const SEAMS =
	"M0 352q400-6 800 0t800 0M0 372q400 8 800 0t800 0M0 414q400-6 800 0t800 0";
const POSTS = Array.from(
	{ length: 33 },
	(_, index) => `M${index * 50 + 4} 318v-18h3v18z`
).join("");
const PAD_LIGHTS = Array.from({ length: 14 }, (_, index) => {
	const angle = (index / 14) * Math.PI * 2;
	return [
		Math.round(780 + Math.cos(angle) * 250),
		Math.round(388 + Math.sin(angle) * 36),
	];
});
const LATTICE = Array.from({ length: 9 }, (_, index) => {
	const y = 110 + index * 25;
	return `M1432 ${y}l16 25M1448 ${y}l-16 25`;
}).join("");
const VENT_SLATS = "M430 262h50M430 270h50M430 278h50";
const SANDBAGS: [number, number][] = [
	[20, 404],
	[70, 404],
	[120, 404],
	[44, 386],
	[94, 386],
	[66, 368],
];

/** A rooftop air handler with a round fan in its top. */
function AirUnit({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<path d={`M${x} ${y}h90v44h-90z`} fill="var(--l4d-metal)" />
			<path d={`M${x} ${y}h90v6h-90z`} fill="var(--l4d-metal-light)" />
			<path
				d={`M${x + 8} ${y + 14}h74M${x + 8} ${y + 24}h74M${x + 8} ${y + 34}h74`}
				stroke="var(--l4d-metal-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** The stair housing, its red door and the lamp over it. */
function Bulkhead() {
	return (
		<g>
			<path d="M410 334V238h150v96z" fill="var(--l4d-wall)" />
			<path d="M400 238h170v-10H400z" fill="var(--l4d-coping)" />
			<path d="M426 228v-22h66v22z" fill="var(--l4d-metal)" />
			<path d={VENT_SLATS} stroke="var(--l4d-metal-dark)" strokeWidth="3" />
			<ellipse cx="514" cy="268" fill="var(--l4d-lamp-halo)" rx="40" ry="30" />
			<path d="M494 334v-58h40v58z" fill="var(--l4d-door)" />
			<path d="M500 284h28v14h-28z" fill="var(--l4d-door-dark)" />
			<path d="M504 260h20v8h-20z" fill="var(--l4d-lamp)" />
			<path d="M430 296h44v26h-44z" fill="var(--l4d-sign)" />
		</g>
	);
}

/** The water tank on its legs, at the right of the roof. */
function WaterTank() {
	return (
		<g>
			<path
				d="M1158 336l10-96h6l-8 96zM1242 336l-10-96h-6l8 96zM1198 336v-96h4v96z"
				fill="var(--l4d-metal-dark)"
			/>
			<path
				d="M1166 300l68-30M1234 300l-68-30"
				stroke="var(--l4d-metal-dark)"
				strokeWidth="3"
			/>
			<path d="M1146 242v-72h108v72z" fill="var(--l4d-tank)" />
			<path d="M1140 172l60-30 60 30z" fill="var(--l4d-metal-dark)" />
			<path
				d="M1146 192h108M1146 220h108"
				stroke="var(--l4d-metal-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** The searchlight on its tripod; the beam itself is drawn behind the city. */
function Searchlight() {
	return (
		<g>
			<path
				d="M998 304l-22 48h5l19-40 19 40h5l-22-48z"
				fill="var(--l4d-metal-dark)"
			/>
			<circle cx="1000" cy="300" fill="var(--l4d-lamp-halo)" r="34" />
			<path
				d="M984 312l-6-22 34-14 10 22z"
				fill="var(--l4d-metal)"
				stroke="var(--l4d-metal-dark)"
				strokeWidth="3"
			/>
			<path d="M1012 276l10 22 6-3-10-22z" fill="var(--l4d-lamp)" />
		</g>
	);
}

/** A hospital gurney, abandoned up front. */
function Gurney() {
	return (
		<g fill="var(--l4d-front)">
			<path d="M1310 392h190v12h-190zM1296 382h14v22h-14z" />
			<path d="M1330 404l-8 26h6l8-26zM1480 404l8 26h-6l-8-26z" />
			<path d="M1320 386q20-14 60-12h100v18h-160z" fill="var(--l4d-sheet)" />
			<circle cx="1326" cy="432" r="6" />
			<circle cx="1486" cy="432" r="6" />
		</g>
	);
}

export function HospitalRoof() {
	return (
		<g>
			<rect fill="var(--l4d-deck)" height="160" width="1600" y="280" />
			<g transform="translate(0 -54)">
				{/* The parapet with its rail posts, then the tar deck. */}
				<path d={POSTS} fill="var(--l4d-metal-dark)" />
				<path d="M0 302h1600v3H0z" fill="var(--l4d-metal-dark)" />
				<path d="M0 316h1600v20H0z" fill="var(--l4d-wall)" />
				<path d="M0 314h1600v6H0z" fill="var(--l4d-coping)" />
				<path d={SEAMS} fill="none" stroke="var(--l4d-seam)" strokeWidth="3" />

				{/* The radio mast and its beacon. */}
				<path
					d="M1430 336l10-226l10 226z"
					fill="none"
					stroke="var(--l4d-metal-dark)"
					strokeWidth="4"
				/>
				<path d={LATTICE} stroke="var(--l4d-metal-dark)" strokeWidth="2" />
				<circle cx="1440" cy="106" fill="var(--l4d-beacon-halo)" r="18" />
				<circle
					className="game-pulse"
					cx="1440"
					cy="106"
					fill="var(--l4d-beacon)"
					r="5"
				/>

				<Bulkhead />
				<WaterTank />
				<AirUnit x={612} y={292} />
				<AirUnit x={1290} y={292} />
				<path
					d="M720 336v-34h14v34zM714 302h26v6h-26z"
					fill="var(--l4d-metal)"
				/>

				{/* The helipad: painted ring, the letter, edge lights. */}
				<ellipse cx="780" cy="388" fill="var(--l4d-pad)" rx="262" ry="40" />
				<ellipse
					cx="780"
					cy="388"
					fill="none"
					rx="210"
					ry="30"
					stroke="var(--l4d-pad-mark)"
					strokeWidth="5"
				/>
				<path
					d="M734 372h18v32h-18zM808 372h18v32h-18zM752 384h56v8h-56z"
					fill="var(--l4d-pad-mark)"
				/>
				<g fill="var(--l4d-pad-light)">
					{PAD_LIGHTS.map(([x, y]) => (
						<circle cx={x} cy={y} key={`${x}-${y}`} r="3.5" />
					))}
				</g>

				<Searchlight />

				{/* Supplies by the pad: crates, an ammo box and the radio. */}
				<path
					d="M560 352h62v46h-62zM572 318h44v34h-44z"
					fill="var(--l4d-crate)"
				/>
				<path
					d="M560 352l62 46M622 352l-62 46M572 318l44 34"
					stroke="var(--l4d-crate-dark)"
					strokeWidth="3"
				/>
				<path d="M1050 366h56v28h-56z" fill="var(--l4d-ammo)" />
				<path d="M1060 360h36v6h-36z" fill="var(--l4d-metal-dark)" />
				<path d="M1064 330h34v36h-34z" fill="var(--l4d-metal)" />
				<path d="M1094 330l8-34h3l-8 34z" fill="var(--l4d-metal-dark)" />
				<circle cx="1074" cy="344" fill="var(--l4d-lamp)" r="4" />
				<path d="M1070 352h22v6h-22z" fill="var(--l4d-metal-dark)" />
			</g>

			{/* Up front: the roof edge, sandbags and the gurney. */}
			<path d="M0 440v-16q400-10 800 0t800 0v16z" fill="var(--l4d-front)" />
			<g fill="var(--l4d-sandbag)">
				{SANDBAGS.map(([x, y]) => (
					<rect height="22" key={`${x}-${y}`} rx="10" width="56" x={x} y={y} />
				))}
			</g>
			<Gurney />
			{/* Propane tanks and a fuel can by the edge. */}
			<g fill="var(--l4d-tank)">
				<rect height="44" rx="12" width="26" x="900" y="384" />
				<rect height="40" rx="12" width="26" x="930" y="388" />
			</g>
			<path
				d="M906 384h14v-6h-14zM936 388h14v-6h-14z"
				fill="var(--l4d-metal-dark)"
			/>
			<path d="M972 430v-34l8-8h26v42z" fill="var(--l4d-door)" />
		</g>
	);
}
