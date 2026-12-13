import {
	Armory,
	Chevrons,
	Core,
	CoverBlock,
	Marine,
	Nest,
	Pouncer,
	UpgradeBadge,
} from "./ns2-combat-parts";

/**
 * The backdrop of the NS2: Combat page: an original flat illustration of a
 * small round arena built around a reactor core. Lamps hang over a domed
 * chamber ringed with red slit lights; the banded core glows white-hot on a
 * raised ring deck, the marine upgrade station stands on one side and an
 * alien nest swells on the other. In front a marine fires as he levels up,
 * gold chevrons rising over him, while an alien pounces at him across the
 * core, with upgrade badges floating overhead and cover blocks and growth
 * in the foreground. Colours are CSS variables (`--nsc-*` in
 * themes/ns2-combat.css): the arena under full work lights by day, and in
 * red combat light at night.
 */

/** The centre of the arena: the core, the dome and the floor lines meet here. */
const CX = 800;

/** Radial ribs of the dome, between its inner and outer arch. */
const RIBS = Array.from({ length: 11 }, (_, index) => {
	const angle = (Math.PI * (index + 1)) / 12;
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	return `M${Math.round(CX + 280 * cos)} ${Math.round(262 - 170 * sin)}L${Math.round(CX + 330 * cos)} ${Math.round(262 - 200 * sin)}`;
}).join("");

/** The red slit lights in the dome band, between the ribs. */
const SLITS = Array.from({ length: 10 }, (_, index) => {
	const angle = (Math.PI * (index + 1.5)) / 12;
	const x = Math.round(CX + 305 * Math.cos(angle));
	const y = Math.round(262 - 185 * Math.sin(angle));
	return `M${x - 3} ${y - 7}h6v14h-6z`;
}).join("");

/** Deck lines running out from the core across the arena floor. */
const FLOOR_RAYS = [-1500, -900, -420, -60, 280, 640, 1100, 1700, 2300]
	.map((x) => `M${CX} 352L${x + 400} 440`)
	.join("");

/** Overhead lamps on the right, as their x positions. */
const LAMPS = [1060, 1210, 1360, 1510];

/** Sparks and level-up flecks in the air, as [x, y, size]. */
const SPARKS = Array.from({ length: 18 }, (_, index) => [
	960 + ((index * 233) % 620),
	30 + ((index * 71) % 170),
	index % 4 === 0 ? 5 : 3,
]);

export function Ns2CombatScene() {
	return (
		<>
			{/* The hanging lamp rig, its light, and badges drifting under it. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path
					d={LAMPS.map((x) => `M${x - 30} 84h60l70 220H${x - 100}z`).join("")}
					fill="var(--nsc-beam)"
				/>
				<path
					d="M1100 0v64M1460 0v64"
					stroke="var(--nsc-truss)"
					strokeWidth="4"
				/>
				<path d="M1010 62h560v14H1010z" fill="var(--nsc-truss)" />
				<path
					d={LAMPS.map((x) => `M${x - 32} 76h64l-6 10h-52z`).join("")}
					fill="var(--nsc-truss)"
				/>
				<path
					d={LAMPS.map((x) => `M${x - 24} 86h48v4h-48z`).join("")}
					fill="var(--nsc-lamp)"
				/>
				<path
					d={SPARKS.map(
						([x, y, s]) => `M${x} ${y - s}l${s} ${s}-${s} ${s}-${s}-${s}z`
					).join("")}
					fill="var(--nsc-spark)"
				/>
				<g className="game-drift">
					<UpgradeBadge mark="chevron" r={26} x={1180} y={176} />
					<UpgradeBadge mark="plus" r={20} x={1440} y={150} />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The domed chamber: side walls, the dome band, its ribs and slit lights. */}
				<path
					d="M0 352V262H470A330 200 0 0 1 1130 262H1600V352z"
					fill="var(--nsc-wall-far)"
				/>
				<path
					d="M520 352V262A280 170 0 0 1 1080 262V352z"
					fill="var(--nsc-wall-deep)"
				/>
				<path d={RIBS} stroke="var(--nsc-wall-rib)" strokeWidth="8" />
				<path className="game-pulse" d={SLITS} fill="var(--nsc-red)" />
				<path
					d="M0 286h470v14H0zM1130 286h470v14h-470zM0 340h520v12H0zM1080 340h520v12h-520z"
					fill="var(--nsc-wall-band)"
				/>
				<path
					d="M40 274h90v4H40zM190 274h90v4h-90zM1330 274h90v4h-90zM1480 274h90v4h-90z"
					fill="var(--nsc-lamp)"
				/>

				{/* The marine spawn door on the left, the alien tunnel on the right. */}
				<path d="M200 352V300h112v52z" fill="var(--nsc-wall-dark)" />
				<path d="M212 352v-42h88v42z" fill="var(--nsc-door)" />
				<path d="M255 352v-42h2v42z" fill="var(--nsc-wall-dark)" />
				<path d="M212 304h88v4h-88z" fill="var(--nsc-red)" />
				<path
					d="M1250 352V262q60-46 130-40q60 6 100 40q50 30 120 26V352z"
					fill="var(--nsc-growth)"
				/>
				<path
					d="M1310 352q0-62 66-66q66 4 66 66z"
					fill="var(--nsc-alien-dark)"
				/>
				<ellipse
					className="game-pulse"
					cx="1376"
					cy="336"
					fill="var(--nsc-alien-glow)"
					rx="26"
					ry="12"
				/>
				<path
					d="M1180 300q40-30 70-20M1150 328q50-10 100 0M1500 300q30-24 60-10"
					fill="none"
					stroke="var(--nsc-growth-dark)"
					strokeLinecap="round"
					strokeWidth="7"
				/>

				{/* The arena floor and its deck lines, all leading to the core. */}
				<path d="M0 440V352h1600v88z" fill="var(--nsc-floor)" />
				<path
					d={`${FLOOR_RAYS}M0 378h1600M0 410h1600`}
					stroke="var(--nsc-floor-line)"
					strokeWidth="3"
				/>

				{/* The ring deck round the core: its far half, the core, its near half. */}
				<path
					d={`M${CX - 270} 340A270 24 0 0 1 ${CX + 270} 340z`}
					fill="var(--nsc-deck)"
				/>
				<Core x={CX} />
				<path
					d={`M${CX - 270} 340A270 24 0 0 0 ${CX + 270} 340z`}
					fill="var(--nsc-deck)"
				/>
				<path
					d={`M${CX - 270} 340A270 24 0 0 0 ${CX + 270} 340v14A270 24 0 0 1 ${CX - 270} 354z`}
					fill="var(--nsc-deck-edge)"
				/>
				<path
					d={`M${CX - 270} 354l-70 22h44l60-20zM${CX + 270} 354l70 22h-44l-60-20z`}
					fill="var(--nsc-deck-edge)"
				/>
				<path
					d={`M${CX - 250} 328A250 22 0 0 0 ${CX + 250} 328M${CX - 230} 332v18M${CX - 150} 340v18M${CX - 60} 344v18M${CX + 60} 344v18M${CX + 150} 340v18M${CX + 230} 332v18`}
					fill="none"
					stroke="var(--nsc-rail)"
					strokeWidth="4"
				/>
				<path
					d={`M${CX - 90} 364h180v6H${CX - 90}z`}
					fill="var(--nsc-hazard)"
				/>

				{/* The upgrade station and the alien nest flanking the ring. */}
				<Armory x={420} />
				<Nest x={1200} />

				{/* The fight: a marine levelling up as he fires, an alien pouncing. */}
				<ellipse cx="618" cy="398" fill="var(--nsc-xp-halo)" rx="70" ry="14" />
				<path d="M566 398l18-150h68l18 150z" fill="var(--nsc-xp-halo)" />
				<ellipse
					cx="618"
					cy="398"
					fill="none"
					rx="50"
					ry="9"
					stroke="var(--nsc-xp)"
					strokeWidth="4"
				/>
				<path
					d="M724 324h44M790 324h44M856 324h34"
					stroke="var(--nsc-tracer)"
					strokeLinecap="round"
					strokeWidth="4"
				/>
				<path
					d="M1090 292h52M1080 306h74M1094 320h40"
					stroke="var(--nsc-alien-light)"
					strokeLinecap="round"
					strokeWidth="4"
				/>
				<Pouncer x={990} y={302} />
				<Marine x={610} y={398} />
				<g className="game-pulse">
					<Chevrons size={14} x={612} y={262} />
				</g>
				<path
					d="M556 300l4 4-4 4-4-4zM680 270l5 5-5 5-5-5zM664 346l4 4-4 4-4-4zM566 236l3 3-3 3-3-3z"
					fill="var(--nsc-xp)"
				/>

				{/* Up front: cover blocks, a dropped ammo case and alien growth. */}
				<CoverBlock h={62} w={190} x={-20} />
				<CoverBlock h={40} w={110} x={180} />
				<path d="M478 440v-22h44v22z" fill="var(--nsc-cover)" />
				<path d="M478 418h44v6h-44z" fill="var(--nsc-hazard)" />
				<path
					d="M1330 440q24-56 90-58q52-12 84 18q50 6 96 6V440z"
					fill="var(--nsc-growth-dark)"
				/>
				<path
					d="M1384 392l8-34 10 32zM1452 382l10-40 10 38zM1528 398l8-28 8 28z"
					fill="var(--nsc-alien)"
				/>
				<g className="game-pulse">
					<circle cx="1420" cy="410" fill="var(--nsc-alien-glow)" r="7" />
					<circle cx="1490" cy="402" fill="var(--nsc-alien-glow)" r="5" />
					<circle cx="1560" cy="418" fill="var(--nsc-alien-glow)" r="6" />
				</g>
				<path d="M0 440v-8h1600v8z" fill="var(--nsc-front)" />
			</svg>
		</>
	);
}
