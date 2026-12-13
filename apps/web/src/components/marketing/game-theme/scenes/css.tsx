import { Crate, House, Lantern, Laundry, Stall } from "./css-parts";

/**
 * The backdrop of the Counter-Strike: Source page: an original flat
 * illustration of an Italian market street. Plastered houses with green
 * shutters stand along the cobbles, a stone archway in the middle opens on a
 * lane beyond, washing hangs between the windows, a striped stall sells fruit
 * and a bell tower rises over the roofs, with cypress hills behind. Colours are
 * CSS variables (`--cx-*` in themes/css.css): a hot blue afternoon, and a warm
 * evening when the windows and lanterns are lit.
 */

const STARS = Array.from({ length: 34 }, (_, index) => ({
	r: index % 4 === 0 ? 1.5 : 1,
	x: (index * 389 + 73) % 1600,
	y: 10 + ((index * 167) % 180),
}));

const HOUSES = [
	{ cols: 2, top: 250, w: 150, wall: "var(--cx-wall-a)", x: 0 },
	{ cols: 3, top: 228, w: 170, wall: "var(--cx-wall-b)", x: 150 },
	{ cols: 2, top: 240, w: 160, wall: "var(--cx-wall-c)", x: 320 },
	{ cols: 3, top: 200, w: 210, wall: "var(--cx-wall-a)", x: 480 },
	{ cols: 3, top: 150, w: 220, wall: "var(--cx-plaster)", x: 690 },
	{ cols: 2, top: 176, w: 170, wall: "var(--cx-wall-c)", x: 910 },
	{ cols: 3, top: 196, w: 190, wall: "var(--cx-wall-b)", x: 1080 },
	{ cols: 2, top: 160, w: 150, wall: "var(--cx-wall-a)", x: 1270 },
	{ cols: 3, top: 214, w: 180, wall: "var(--cx-wall-c)", x: 1420 },
];

const CYPRESS = [
	[620, 150, 50],
	[652, 160, 40],
	[930, 110, 50],
	[1290, 106, 56],
	[1330, 118, 44],
	[1560, 150, 46],
];

const COBBLES = [410, 422, 434]
	.flatMap((y, row) =>
		Array.from(
			{ length: 82 },
			(_, i) => `M${i * 20 + (row % 2) * 10 - 10} ${y}a9 5 0 0 1 18 0`
		)
	)
	.join("");

export function CssScene() {
	return (
		<>
			{/* Stars, high cloud and the sun or moon, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--cx-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<circle cx="1290" cy="84" fill="var(--cx-sun-halo)" r="64" />
				<circle cx="1290" cy="84" fill="var(--cx-sun)" r="28" />
				<g fill="var(--cx-moon-mark)">
					<circle cx="1281" cy="76" r="5" />
					<circle cx="1298" cy="94" r="4" />
				</g>
				<g className="game-drift">
					<path
						d="M840 120h200M890 136h120M1380 160h160M1420 176h90M700 60h130"
						stroke="var(--cx-cloud)"
						strokeLinecap="round"
						strokeWidth="14"
					/>
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Cypress hills, and the bell tower over the roofs. */}
				<path
					d="M0 440V222c120-18 250-26 380-24s200 4 300-14 240-62 420-64 300 30 500 52V440z"
					fill="var(--cx-hill)"
				/>
				<g fill="var(--cx-cypress)">
					{CYPRESS.map(([x, y, h]) => (
						<ellipse cx={x} cy={y + h / 2} key={x} rx={h / 5} ry={h / 2 + 4} />
					))}
				</g>
				<path d="M990 400V84h52v316z" fill="var(--cx-tower)" />
				<path d="M1028 400V84h14v316z" fill="var(--cx-tower-shade)" />
				<path d="M984 86l32-38 32 38z" fill="var(--cx-far-roof)" />
				<path
					d="M998 100h36v6h-36zM998 150h36v6h-36z"
					fill="var(--cx-tower-shade)"
				/>
				<path
					d="M1002 138v-18a7 7 0 0 1 14 0v18zM1018 138v-18a7 7 0 0 1 14 0v18z"
					fill="var(--cx-belfry)"
				/>
				<path
					d="M330 400V204h84v196zM40 400V216h74v184zM1430 400V176h96v224zM1110 400V166h84v234zM1200 400V184h52v216z"
					fill="var(--cx-far)"
				/>
				<path
					d="M326 206h92l-8-8h-76zM36 218h82l-8-8h-66zM1426 178h104l-8-8h-88zM1106 168h92l-8-8h-76zM1196 186h60l-6-6h-48z"
					fill="var(--cx-far-roof)"
				/>

				{/* The houses along the street, the archway in the middle. */}
				{HOUSES.map((house) => (
					<House key={house.x} {...house} />
				))}
				<rect
					fill="var(--cx-plaster)"
					height="140"
					width="220"
					x="690"
					y="262"
				/>
				<path
					d="M734 400V318a66 66 0 0 1 132 0V400"
					fill="none"
					stroke="var(--cx-stone)"
					strokeWidth="12"
				/>
				<path d="M742 400V318a58 58 0 0 1 116 0V400z" fill="var(--cx-shade)" />
				<path d="M770 400V336a30 30 0 0 1 60 0V400z" fill="var(--cx-through)" />
				<path d="M792 252h16l-3 14h-10z" fill="var(--cx-stone)" />
				<path
					d="M770 254h60M774 254v-26M786 254v-26M798 254v-26M810 254v-26M822 254v-26"
					stroke="var(--cx-lamp)"
					strokeWidth="2"
				/>
				<path d="M768 226h64" stroke="var(--cx-lamp)" strokeWidth="3" />
				<g fill="var(--cx-fruit-a)">
					<circle cx="1110" cy="214" r="5" />
					<circle cx="1124" cy="214" r="5" />
					<circle cx="1306" cy="178" r="5" />
					<circle cx="1320" cy="178" r="5" />
				</g>
				<path
					d="M1100 220h34v8h-34zM1296 184h34v8h-34z"
					fill="var(--cx-shutter)"
				/>

				{/* Washing strung between the windows, and two lanterns. */}
				<Laundry count={6} sag={22} x1={610} x2={900} y1={214} y2={206} />
				<Laundry count={5} sag={18} x1={1020} x2={1300} y1={240} y2={232} />
				<Laundry count={4} sag={16} x1={1340} x2={1560} y1={286} y2={292} />
				<Lantern x={690} y={262} />
				<Lantern x={1270} y={250} />

				{/* The cobbles and the kerb. */}
				<path d="M0 400h1600v40H0z" fill="var(--cx-street)" />
				<path d="M0 398h1600v6H0z" fill="var(--cx-curb)" />
				<path
					d={COBBLES}
					fill="none"
					stroke="var(--cx-cobble)"
					strokeWidth="3"
				/>

				{/* The market: a stall, crates by the arch, a cart of melons. */}
				<Stall x={440} />
				<Crate fruit="var(--cx-fruit-b)" x={930} y={374} />
				<Crate fruit="var(--cx-fruit-a)" x={984} y={374} />
				<Crate fruit="var(--cx-fruit-c)" x={956} y={348} />
				<g>
					<path d="M1110 376h120l-10 18h-100z" fill="var(--cx-wood)" />
					<g fill="var(--cx-fruit-c)">
						<ellipse cx="1136" cy="368" rx="16" ry="11" />
						<ellipse cx="1166" cy="366" rx="16" ry="11" />
						<ellipse cx="1196" cy="368" rx="16" ry="11" />
						<ellipse cx="1152" cy="354" rx="15" ry="10" />
						<ellipse cx="1182" cy="354" rx="15" ry="10" />
					</g>
					<path
						d="M1230 380l50-24"
						stroke="var(--cx-wood-dark)"
						strokeWidth="5"
					/>
					<circle cx="1140" cy="404" fill="var(--cx-wood-dark)" r="14" />
					<circle cx="1140" cy="404" fill="var(--cx-wood)" r="5" />
				</g>

				{/* Up front: crates, a barrel and a potted lemon tree. */}
				<g fill="var(--cx-front)">
					<path d="M20 440v-58h70v58zM96 440v-40h56v40zM44 382v-34h50v34z" />
					<path d="M1470 440v-44a26 8 0 0 1 52 0v44z" />
					<path d="M1530 440v-52h60v52z" />
					<path d="M300 440l-8-34h40l-8 34z" />
				</g>
				<path
					d="M20 396h70M20 412h70M96 418h56M1470 410h52M1470 426h52"
					stroke="var(--cx-front-light)"
					strokeWidth="3"
				/>
				<circle cx="312" cy="388" fill="var(--cx-leaf)" r="22" />
				<g fill="var(--cx-fruit-b)">
					<circle cx="304" cy="380" r="4" />
					<circle cx="320" cy="392" r="4" />
					<circle cx="316" cy="376" r="3" />
				</g>
			</svg>
		</>
	);
}
