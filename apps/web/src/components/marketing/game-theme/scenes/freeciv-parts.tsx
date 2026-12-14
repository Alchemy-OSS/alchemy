/**
 * Parts of the Freeciv scene: the walled city with its temple and domed
 * palace, a trireme, the lighthouse wonder, and the front row of map tiles.
 * Colours are `--freeciv-*` variables.
 */

const TILE_FILLS = [
	"var(--freeciv-grass)",
	"var(--freeciv-plains)",
	"var(--freeciv-grass-dark)",
	"var(--freeciv-desert)",
	"var(--freeciv-plains)",
	"var(--freeciv-grass)",
];

const WALL_TOP = Array.from(
	{ length: 30 },
	(_, index) => `M${566 + index * 16} 298h9v-8h-9z`
).join("");

/** The city on its hill: palace, temple, houses, then the crenellated wall. */
export function City() {
	let columns = "";
	for (let x = 630; x <= 726; x += 16) {
		columns += `M${x} 290v-38h7v38z`;
	}
	return (
		<g>
			{/* The palace and its dome, a round granary, houses. */}
			<path d="M810 300v-76h120v76z" fill="var(--freeciv-stone)" />
			<path d="M822 224q48-62 96 0z" fill="var(--freeciv-dome)" />
			<path d="M868 172h4v-14h-4z" fill="var(--freeciv-dome)" />
			<path d="M806 228h128v-8H806z" fill="var(--freeciv-stone-shade)" />
			<path
				d="M960 300v-56h40v56zM956 246l24-22 24 22z"
				fill="var(--freeciv-stone-shade)"
			/>
			<path
				d="M746 300v-30h50v30zM940 300v-26h20v26zM1004 300v-30h30v30zM584 300v-26h36v26z"
				fill="var(--freeciv-stone)"
			/>
			<path
				d="M742 272l29-18 29 18zM936 276l14-12 14 12zM1000 272l19-14 19 14zM580 276l22-14 22 14z"
				fill="var(--freeciv-roof)"
			/>
			<path
				d="M826 244h10v16h-10zM850 244h10v16h-10zM880 244h10v16h-10zM904 244h10v16h-10zM760 280h8v10h-8zM1012 282h8v10h-8z"
				fill="var(--freeciv-window)"
			/>
			{/* The temple: steps, columns and pediment. */}
			<path
				d="M616 300v-10h128v10zM622 252h116v-8H622z"
				fill="var(--freeciv-marble)"
			/>
			<path d={columns} fill="var(--freeciv-marble)" />
			<path d="M618 244l62-26 62 26z" fill="var(--freeciv-marble-shade)" />
			{/* The wall with towers, a gate and pennants. */}
			<path d="M560 334v-36h480v36z" fill="var(--freeciv-wall)" />
			<path d={WALL_TOP} fill="var(--freeciv-wall)" />
			<path
				d="M548 334v-56h28v56zM688 334v-60h28v60zM884 334v-60h28v60zM1028 334v-56h28v56z"
				fill="var(--freeciv-wall-shade)"
			/>
			<path d="M782 334v-22q18-22 36 0v22z" fill="var(--freeciv-gate)" />
			<path
				d="M562 278v-24M702 274v-24M898 274v-24M1042 278v-24"
				stroke="var(--freeciv-wood)"
				strokeWidth="2"
			/>
			<path
				d="M563 254l16 5-16 5zM703 250l16 5-16 5zM899 250l16 5-16 5zM1043 254l16 5-16 5z"
				fill="var(--primary)"
			/>
			<g fill="var(--freeciv-torch)">
				<circle cx="772" cy="318" r="3" />
				<circle cx="828" cy="318" r="3" />
			</g>
		</g>
	);
}

/** A trireme under a striped square sail, oars out. */
export function Trireme() {
	return (
		<g>
			<path
				d="M1228 336q60 14 140 0l14-14-10 2q-70 10-140 0l-12-8z"
				fill="var(--freeciv-wood)"
			/>
			<path
				d="M1250 338l-8 14M1268 340l-8 14M1286 341l-8 14M1304 341l-8 14M1322 340l-8 14M1340 338l-8 14"
				stroke="var(--freeciv-wood)"
				strokeWidth="2"
			/>
			<path d="M1300 326v-70h4v70z" fill="var(--freeciv-wood)" />
			<path d="M1272 264h60v44h-60z" fill="var(--freeciv-sail)" />
			<path d="M1272 278h60v8h-60zM1272 294h60v6h-60z" fill="var(--primary)" />
		</g>
	);
}

/** The lighthouse wonder on its rock, with the fire on top. */
export function Lighthouse() {
	return (
		<g>
			<path d="M1430 346q10-24 50-28 40 4 56 28z" fill="var(--freeciv-rock)" />
			<path
				d="M1452 326v-38h56v38zM1462 288v-48h36v48zM1470 240v-30h20v30z"
				fill="var(--freeciv-marble)"
			/>
			<path
				d="M1488 326v-38h20v38zM1488 288v-48h10v48z"
				fill="var(--freeciv-marble-shade)"
			/>
			<path
				d="M1474 302h12v14h-12zM1476 254h8v12h-8z"
				fill="var(--freeciv-window)"
			/>
			<circle
				className="game-pulse"
				cx="1480"
				cy="200"
				fill="var(--freeciv-glow)"
				r="34"
			/>
			<path d="M1472 210q2-16 8-24 6 8 8 24z" fill="var(--freeciv-torch)" />
		</g>
	);
}

/** A cone of forest: three dark pines. */
export function Forest({ x, y }: { x: number; y: number }) {
	return (
		<path
			d={`M${x - 20} ${y}l10-30 10 30zM${x - 4} ${y + 4}l12-38 12 38zM${x + 14} ${y}l10-28 10 28z`}
			fill="var(--freeciv-forest)"
		/>
	);
}

/** The front of the map: three rows of diamond terrain tiles. */
export function Tiles() {
	const tiles: { d: string; fill: string; key: string }[] = [];
	for (let row = 0; row < 3; row += 1) {
		const cy = 388 + row * 30;
		const shift = row % 2 === 1 ? 80 : 0;
		for (let i = 0; i < 11; i += 1) {
			const cx = i * 160 + shift;
			tiles.push({
				d: `M${cx - 80} ${cy}l80-30 80 30-80 30z`,
				fill:
					TILE_FILLS[(i + row * 2) % TILE_FILLS.length] ??
					"var(--freeciv-grass)",
				key: `${row}-${i}`,
			});
		}
	}
	return (
		<g>
			{tiles.map((tile) => (
				<path
					d={tile.d}
					fill={tile.fill}
					key={tile.key}
					stroke="var(--freeciv-tile-edge)"
					strokeWidth="2"
				/>
			))}
			{/* Irrigation ditches on two plains tiles, hills on one. */}
			<path
				d="M130 380l40 14M150 374l40 14M1090 410l40 14M1110 404l40 14"
				stroke="var(--freeciv-water)"
				strokeWidth="4"
			/>
			<path
				d="M1250 400q20-26 40 0zM1278 404q24-30 48 0z"
				fill="var(--freeciv-hill)"
			/>
		</g>
	);
}

/** A settlers' wagon and a catapult on the tiles. */
export function Units() {
	return (
		<g>
			<path d="M612 402v-16q20-18 50 0v16z" fill="var(--freeciv-sail)" />
			<path d="M606 402h62v6h-62z" fill="var(--freeciv-wood)" />
			<path
				d="M940 410l8-6h44l6 6zM962 404l30-34 4 4-28 30z"
				fill="var(--freeciv-wood)"
			/>
			<circle cx="996" cy="370" fill="var(--freeciv-rock)" r="5" />
			<g fill="var(--freeciv-wheel)">
				<circle cx="618" cy="410" r="7" />
				<circle cx="656" cy="410" r="7" />
				<circle cx="952" cy="414" r="6" />
				<circle cx="986" cy="414" r="6" />
			</g>
		</g>
	);
}
