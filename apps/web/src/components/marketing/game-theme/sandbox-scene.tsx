/**
 * The backdrop of the Garry's Mod page: an original flat illustration of an
 * empty building field. A lawn with a construction grid runs to a low concrete
 * wall and a plain white block. In the middle stand a bathtub on mismatched
 * wheels, lifted by balloons, and a wobbly tower of stacked props, while a
 * tool beam holds a sofa in the air. Colours are CSS variables (`--gm-*` in
 * themes/gmod.css) for day and night.
 */

const HORIZON = 292;
const CENTRE = 800;

/** Grid lines across the lawn, closer together towards the horizon. */
const GRID_ROWS = [296, 301, 308, 318, 332, 352, 380, 420];
/** Grid lines running away from the viewer: where each leaves the picture. */
const GRID_RAYS = Array.from({ length: 33 }, (_, index) => (index - 16) * 140);
const GRID = [
	...GRID_ROWS.map((y) => `M0 ${y}h1600`),
	...GRID_RAYS.map(
		(reach) =>
			`M${CENTRE + Math.round(reach / 37)} ${HORIZON + 4}L${CENTRE + reach} 440`
	),
].join("");

const WALL_SEAMS = Array.from({ length: 20 }, (_, index) => 40 + index * 80);

/** Stars of the night sky, scattered by a fixed rule. */
const STARS = Array.from({ length: 48 }, (_, index) => ({
	r: index % 5 === 0 ? 1.9 : 1.2,
	x: (index * 617 + 90) % 1600,
	y: (index * index * 37 + index * 91 + 12) % 290,
}));

type Toy = "blue" | "green" | "orange" | "red" | "yellow";

/** The balloons that hold the bathtub up, each tied to a knot on its rim. */
const BUNCH: {
	colour: Toy;
	knot: [number, number];
	r: number;
	x: number;
	y: number;
}[] = [
	{ colour: "orange", knot: [755, 296], r: 21, x: 734, y: 198 },
	{ colour: "blue", knot: [873, 288], r: 25, x: 812, y: 152 },
	{ colour: "yellow", knot: [873, 288], r: 28, x: 852, y: 120 },
	{ colour: "red", knot: [873, 288], r: 26, x: 896, y: 148 },
	{ colour: "green", knot: [873, 288], r: 22, x: 862, y: 180 },
];
const STRINGS = BUNCH.map(({ knot: [kx, ky], r, x, y }) => {
	const tail = Math.round(y + r * 1.42);
	return `M${kx} ${ky}Q${kx} ${Math.round((ky + tail) / 2)} ${x} ${tail}`;
}).join("");

/** A balloon, drawn around its middle. */
function Balloon({
	colour,
	r,
	x,
	y,
}: {
	colour: Toy;
	r: number;
	x: number;
	y: number;
}) {
	return (
		<g fill={`var(--gm-${colour})`} transform={`translate(${x} ${y})`}>
			<path d={`M0 ${r}l${-r * 0.25} ${r * 0.5}h${r * 0.5}z`} />
			<ellipse rx={r} ry={r * 1.16} />
			<ellipse
				cx={-r * 0.38}
				cy={-r * 0.48}
				fill="var(--gm-shine)"
				rx={r * 0.18}
				ry={r * 0.3}
				transform={`rotate(30 ${-r * 0.38} ${-r * 0.48})`}
			/>
		</g>
	);
}

/** A balloon that got away, trailing its string. */
function Runaway({
	colour,
	r,
	tilt,
	x,
	y,
}: {
	colour: Toy;
	r: number;
	tilt: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`rotate(${tilt} ${x} ${y})`}>
			<path
				d={`M${x} ${y + r * 1.4}q-7 ${r * 0.7} 0 ${r * 1.4}t0 ${r * 1.4}`}
				fill="none"
				stroke="var(--gm-string)"
				strokeWidth="1.5"
			/>
			<Balloon colour={colour} r={r} x={x} y={y} />
		</g>
	);
}

/** A wooden crate with a slat across, standing on the middle of its base. */
function Crate({
	size,
	tilt = 0,
	x,
	y,
}: {
	size: number;
	tilt?: number;
	x: number;
	y: number;
}) {
	const half = size / 2;
	const edge = size * 0.13;
	return (
		<g transform={`translate(${x} ${y}) rotate(${tilt})`}>
			<rect
				fill="var(--gm-wood)"
				height={size}
				width={size}
				x={-half}
				y={-size}
			/>
			<path
				d={`M${-half + edge} ${-size + edge}L${half - edge} ${-edge}`}
				stroke="var(--gm-wood-dark)"
				strokeWidth={edge}
			/>
			<rect
				fill="none"
				height={size - edge}
				stroke="var(--gm-wood-dark)"
				strokeWidth={edge}
				width={size - edge}
				x={-half + edge / 2}
				y={-size + edge / 2}
			/>
		</g>
	);
}

/** A steel drum with two hoops. */
function Barrel({
	colour,
	h,
	tilt = 0,
	w,
	x,
	y,
}: {
	colour: "blue" | "red";
	h: number;
	tilt?: number;
	w: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) rotate(${tilt})`}>
			<rect
				fill={`var(--gm-${colour})`}
				height={h}
				rx={w * 0.1}
				width={w}
				x={-w / 2}
				y={-h}
			/>
			<path
				d={`M${-w / 2} ${-h * 0.94}h${w}M${-w / 2} ${-h * 0.64}h${w}M${-w / 2} ${-h * 0.34}h${w}`}
				stroke={`var(--gm-${colour}-dark)`}
				strokeWidth={h * 0.08}
			/>
		</g>
	);
}

/** A traffic cone, 50 units tall at scale 1. */
function Cone({
	scale = 1,
	tilt = 0,
	x,
	y,
}: {
	scale?: number;
	tilt?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) rotate(${tilt}) scale(${scale})`}>
			<path d="M-18-6L-4.5-50h9L18-6z" fill="var(--gm-orange)" />
			<path d="M-13.4-21l3.1-10h20.6l3.1 10z" fill="var(--gm-white)" />
			<rect
				fill="var(--gm-orange)"
				height="7"
				rx="2"
				width="50"
				x="-25"
				y="-7"
			/>
		</g>
	);
}

/** A striped melon, drawn around its middle. */
function Melon({
	scale = 1,
	tilt = 0,
	x,
	y,
}: {
	scale?: number;
	tilt?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) rotate(${tilt}) scale(${scale})`}>
			<ellipse fill="var(--gm-green)" rx="17" ry="14" />
			<path
				d="M-9-11.6q-6 11.6 0 23.2M0-13.6q-5 13.6 0 27.2M9-11.6q6 11.6 0 23.2"
				fill="none"
				stroke="var(--gm-green-dark)"
				strokeWidth="3"
			/>
			<ellipse cx="-9" cy="-7" fill="var(--gm-shine)" rx="3" ry="2" />
		</g>
	);
}

/** A kitchen chair seen from the side, with a red pad. */
function Chair({ tilt = 0, x, y }: { tilt?: number; x: number; y: number }) {
	return (
		<g
			fill="var(--gm-wood-dark)"
			transform={`translate(${x} ${y}) rotate(${tilt})`}
		>
			<rect height="64" width="5" x="-19" y="-64" />
			<rect height="30" width="5" x="14" y="-30" />
			<rect height="3" width="28" x="-14" y="-14" />
			<rect height="6" width="40" x="-20" y="-32" />
			<rect height="9" rx="2" width="11" x="-22" y="-67" />
			<rect fill="var(--gm-red)" height="5" rx="2" width="33" x="-13" y="-37" />
		</g>
	);
}

/** A wheel: tyre, rim and a coloured hub. */
function Wheel({
	hub,
	r,
	x,
	y,
}: {
	hub: Toy;
	r: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle fill="var(--gm-ink)" r={r} />
			<circle fill="var(--gm-metal-light)" r={r * 0.6} />
			<circle fill={`var(--gm-${hub})`} r={r * 0.34} />
			<circle fill="var(--gm-ink)" r={r * 0.12} />
		</g>
	);
}

/** A lamp post by the wall; its light only shows at night. */
function Lamp({ flip, x }: { flip?: boolean; x: number }) {
	return (
		<g transform={`translate(${x} ${HORIZON}) scale(${flip ? -1 : 1} 1)`}>
			<path d="M-18-62h12L22 0h-68z" fill="var(--gm-lamp-glow)" />
			<ellipse cx="-12" cy="8" fill="var(--gm-lamp-glow)" rx="44" ry="7" />
			<path d="M-2 0v-68h4V0zM-16-68h18v3h-18z" fill="var(--gm-post)" />
			<circle cx="-12" cy="-62" fill="var(--gm-lamp-glow)" r="11" />
			<rect
				fill="var(--gm-lamp)"
				height="5"
				rx="2"
				width="16"
				x="-20"
				y="-66"
			/>
		</g>
	);
}

/** A clean, flat-bottomed cloud, about 170 units wide at scale 1. */
function Cloud({ scale = 1, x, y }: { scale?: number; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path
				d="M30 60a26 26 0 0 1 4-51.7A38 38 0 0 1 104 14a30 30 0 0 1 52 12 17 17 0 0 1-4 34z"
				fill="var(--gm-cloud)"
			/>
			<path
				d="M30 60A26 26 0 0 1 8.8 46h161.9A17 17 0 0 1 152 60z"
				fill="var(--gm-cloud-shade)"
			/>
		</g>
	);
}

export function SandboxScene() {
	return (
		<>
			{/* High sky: the sun (the moon at night), clouds, stars. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--gm-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={`${x}-${y}`} r={r} />
					))}
				</g>
				<circle cx="1010" cy="96" fill="var(--gm-sun-halo)" r="58" />
				<circle cx="1010" cy="96" fill="var(--gm-sun)" r="38" />
				<g fill="var(--gm-sun-mark)">
					<circle cx="997" cy="86" r="8" />
					<circle cx="1024" cy="106" r="5.5" />
					<circle cx="1002" cy="113" r="3.5" />
				</g>
				<Cloud x={1150} y={170} />
				<Cloud scale={0.8} x={1400} y={64} />
				<Cloud scale={0.66} x={1330} y={300} />
				<Runaway colour="green" r={12} tilt={10} x={1290} y={130} />
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Low clouds and two balloons that got away. */}
				<Cloud scale={1.1} x={96} y={168} />
				<Cloud scale={0.9} x={1420} y={96} />
				<Runaway colour="red" r={15} tilt={12} x={1128} y={112} />
				<Runaway colour="yellow" r={13} tilt={-10} x={446} y={170} />

				{/* The far edge of the map: a pale treeline and a few tall blocks. */}
				<g fill="var(--gm-far)">
					<path d="M0 292v-22q50-12 100-2t110-4 120 2 100-6 130 4 110-2 120 2 100-4 130 4 110-4 120 2 100-2 130 4 140-4v32z" />
					<path d="M430 292v-66h32v66zM472 292v-48h44v48zM1010 292v-58h26v58zM1500 292v-84h40v84z" />
				</g>

				{/* The long concrete wall. */}
				<rect fill="var(--gm-wall)" height="28" width="1600" y={HORIZON - 28} />
				<rect
					fill="var(--gm-wall-cap)"
					height="5"
					width="1600"
					y={HORIZON - 31}
				/>
				<path
					d={WALL_SEAMS.map((x) => `M${x} ${HORIZON - 26}v26`).join("")}
					stroke="var(--gm-wall-shade)"
					strokeWidth="1.5"
				/>
				<rect
					fill="var(--gm-wall-shade)"
					height="4"
					width="1600"
					y={HORIZON - 4}
				/>

				{/* A small block on the left. */}
				<g>
					<rect
						fill="var(--gm-block)"
						height="70"
						width="132"
						x="170"
						y="222"
					/>
					<rect
						fill="var(--gm-block-shade)"
						height="70"
						width="28"
						x="302"
						y="222"
					/>
					<rect
						fill="var(--gm-block-shade)"
						height="6"
						width="168"
						x="166"
						y="217"
					/>
					<rect
						fill="var(--gm-block-dark)"
						height="40"
						width="26"
						x="188"
						y="252"
					/>
					<path
						d="M232 240h22v18h-22zM264 240h22v18h-22z"
						fill="var(--gm-window)"
					/>
				</g>

				{/* The plain white building, with an annex and an open doorway. */}
				<g>
					<rect
						fill="var(--gm-block-shade)"
						height="48"
						width="76"
						x="1096"
						y="244"
					/>
					<rect
						fill="var(--gm-wall-shade)"
						height="5"
						width="82"
						x="1092"
						y="240"
					/>
					<rect
						fill="var(--gm-block)"
						height="118"
						width="232"
						x="1170"
						y="174"
					/>
					<rect
						fill="var(--gm-block-shade)"
						height="118"
						width="44"
						x="1402"
						y="174"
					/>
					<rect
						fill="var(--gm-block-shade)"
						height="7"
						width="288"
						x="1164"
						y="168"
					/>
					<rect
						fill="var(--gm-block)"
						height="20"
						width="44"
						x="1330"
						y="148"
					/>
					<path
						d="M1352 148v-30M1344 126h16"
						stroke="var(--gm-post)"
						strokeWidth="2"
					/>
					<rect
						fill="var(--gm-block-dark)"
						height="58"
						width="70"
						x="1194"
						y="234"
					/>
					<rect
						fill="var(--gm-window)"
						height="8"
						width="70"
						x="1194"
						y="234"
					/>
					<path
						d="M1194 198h70v16h-70zM1290 198h24v16h-24zM1326 198h24v16h-24zM1362 198h24v16h-24zM1290 240h24v16h-24zM1326 240h24v16h-24zM1362 240h24v16h-24zM1116 258h18v12h-18z"
						fill="var(--gm-window)"
					/>
				</g>

				<Lamp x={90} />
				<Lamp x={372} />
				<Lamp x={660} />
				<Lamp flip x={1062} />
				<Lamp flip x={1500} />

				{/* The lawn and its construction grid. */}
				<rect fill="var(--gm-lawn-far)" height="148" width="1600" y={HORIZON} />
				<rect fill="var(--gm-lawn)" height="130" width="1600" y="310" />
				<rect fill="var(--gm-lawn-near)" height="74" width="1600" y="366" />
				<path d={GRID} fill="none" stroke="var(--gm-grid)" strokeWidth="1.5" />

				{/* Props left about the field. */}
				<path d="M254 318h74v-24z" fill="var(--gm-wood)" />
				<path d="M254 318h74v-4h-62z" fill="var(--gm-wood-dark)" />
				<Cone scale={0.36} x={236} y={319} />
				<Crate size={24} x={352} y={320} />
				<Barrel colour="red" h={22} w={15} x={378} y={320} />
				<Crate size={24} x={1262} y={326} />
				<Crate size={18} tilt={-6} x={1264} y={302} />
				<Barrel colour="blue" h={24} w={16} x={1290} y={326} />
				<Wheel hub="yellow" r={10} x={1318} y={317} />
				<Melon scale={0.5} x={1238} y={320} />

				{/* The tower of stacked props. */}
				<ellipse cx="585" cy="389" fill="var(--gm-shadow)" rx="52" ry="6" />
				<Crate size={72} x={585} y={388} />
				<Barrel colour="blue" h={56} w={46} x={579} y={316} />
				<Crate size={46} tilt={5} x={589} y={260} />
				<Chair tilt={-3} x={585} y={215} />
				<Cone scale={0.8} tilt={3} x={589} y={179} />
				<Melon tilt={-12} x={592} y={128} />

				{/* The bathtub on wheels, its thruster and its balloons. */}
				<ellipse cx="812" cy="400" fill="var(--gm-shadow)" rx="100" ry="7" />
				<path
					d={STRINGS}
					fill="none"
					stroke="var(--gm-string)"
					strokeWidth="1.5"
				/>
				{BUNCH.map(({ colour, r, x, y }) => (
					<Balloon colour={colour} key={colour} r={r} x={x} y={y} />
				))}
				<g transform="translate(760 398) rotate(-4)">
					<path d="M-70-92q-36 6-50 12 14 6 50 12z" fill="var(--gm-flame)" />
					<path d="M-70-86q-20 3-28 6 8 3 28 6z" fill="var(--gm-flame-core)" />
					<path d="M-56-94l-16-4v36l16-4z" fill="var(--gm-metal-dark)" />
					<rect
						fill="var(--gm-metal)"
						height="24"
						rx="3"
						width="44"
						x="-58"
						y="-92"
					/>
					<rect fill="var(--gm-red)" height="24" width="8" x="-40" y="-92" />
					<rect
						fill="var(--gm-metal-dark)"
						height="12"
						width="14"
						x="-16"
						y="-86"
					/>
					{/* A rubber duck rides along. */}
					<ellipse cx="58" cy="-106" fill="var(--gm-yellow)" rx="15" ry="10" />
					<circle cx="69" cy="-120" fill="var(--gm-yellow)" r="8.5" />
					<path d="M76-123l10 3-10 4z" fill="var(--gm-orange)" />
					<circle cx="71" cy="-122" fill="var(--gm-ink)" r="1.5" />
					<path
						d="M-10-96C-8-66 6-48 30-48h82c22 0 30-22 32-48z"
						fill="var(--gm-tub)"
					/>
					<path
						d="M4-72c6 12 16 18 30 18h74c14 0 22-8 26-18z"
						fill="var(--gm-tub-shade)"
					/>
					<rect
						fill="var(--gm-tub-shade)"
						height="4"
						width="150"
						x="-8"
						y="-96"
					/>
					<rect
						fill="var(--gm-tub)"
						height="9"
						rx="4.5"
						width="166"
						x="-16"
						y="-104"
					/>
					<path
						d="M136-104v-16h-14v6"
						fill="none"
						stroke="var(--gm-metal-dark)"
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth="5"
					/>
					<rect
						fill="var(--gm-wood)"
						height="7"
						rx="1"
						width="182"
						x="-26"
						y="-48"
					/>
					<rect
						fill="var(--gm-wood-dark)"
						height="2"
						width="182"
						x="-26"
						y="-43"
					/>
					<rect
						fill="var(--gm-metal-dark)"
						height="30"
						width="6"
						x="125"
						y="-41"
					/>
					<Wheel hub="yellow" r={30} x={0} y={-30} />
					<Wheel hub="red" r={12} x={128} y={-12} />
				</g>

				{/* The build tool's beam, holding a sofa in the air. */}
				<ellipse cx="996" cy="412" fill="var(--gm-shadow)" rx="46" ry="5" />
				<ellipse
					cx="1024"
					cy="404"
					fill="var(--gm-beam-glow)"
					rx="30"
					ry="10"
				/>
				<g fill="none" strokeLinecap="round">
					<path
						d="M1024 404C1046 340 1010 270 990 208"
						stroke="var(--gm-beam-glow)"
						strokeWidth="11"
					/>
					<path
						d="M1024 404C1046 340 1010 270 990 208"
						stroke="var(--gm-beam)"
						strokeWidth="4"
					/>
					<path
						d="M1024 404C1046 340 1010 270 990 208"
						stroke="var(--gm-beam-core)"
						strokeWidth="1.5"
					/>
				</g>
				<ellipse cx="1024" cy="404" fill="var(--gm-beam)" rx="13" ry="5" />
				<circle
					className="game-pulse"
					cx="1024"
					cy="403"
					fill="var(--gm-beam-core)"
					r="4.5"
				/>
				<g className="game-drift">
					<g transform="translate(990 205) rotate(-11)">
						<path d="M-46 20h6v6h-6zM40 20h6v6h-6z" fill="var(--gm-ink)" />
						<rect
							fill="var(--gm-red-dark)"
							height="34"
							rx="8"
							width="84"
							x="-42"
							y="-32"
						/>
						<rect
							fill="var(--gm-red-dark)"
							height="16"
							rx="3"
							width="92"
							x="-46"
							y="6"
						/>
						<rect
							fill="var(--gm-red)"
							height="16"
							rx="4"
							width="39"
							x="-40"
							y="-8"
						/>
						<rect
							fill="var(--gm-red)"
							height="16"
							rx="4"
							width="39"
							x="1"
							y="-8"
						/>
						<rect
							fill="var(--gm-red)"
							height="38"
							rx="7"
							width="16"
							x="-55"
							y="-16"
						/>
						<rect
							fill="var(--gm-red)"
							height="38"
							rx="7"
							width="16"
							x="39"
							y="-16"
						/>
					</g>
				</g>

				{/* Up front: more props, close to the viewer. */}
				<Melon x={668} y={424} />
				<Cone scale={0.7} tilt={97} x={926} y={420} />
				<Crate size={124} tilt={-4} x={150} y={476} />
				<Cone scale={1.3} x={258} y={444} />
				<Barrel colour="red" h={92} w={62} x={1452} y={466} />
				<Melon scale={1.7} tilt={14} x={1372} y={428} />
			</svg>
		</>
	);
}
