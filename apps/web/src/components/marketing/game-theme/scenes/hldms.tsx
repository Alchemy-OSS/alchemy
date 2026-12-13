/**
 * The backdrop of the Half-Life Deathmatch: Source page: an original flat
 * illustration of a hydro dam and its stockyard at dusk. A curved concrete
 * wall closes the canyon, white water pours down the spillway in the middle
 * into the pool below, penstocks run down the cliff to the powerhouse at the
 * right, and on the left a gantry crane straddles stacks of shipping
 * containers. Colours are CSS variables (`--hldms-*` in themes/hldms.css): a
 * cool late afternoon, and a blue dusk with small orange lamps.
 */

const STARS = Array.from({ length: 46 }, (_, index) => {
	const x = (index * 181 + 61) % 1600;
	const y = 12 + ((index * 67) % 210);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** Containers in the stockyard: x, y and a colour. */
const CONTAINERS: [number, number, string][] = [
	[36, 322, "var(--hldms-box-a)"],
	[120, 322, "var(--hldms-box-b)"],
	[204, 322, "var(--hldms-box-c)"],
	[288, 322, "var(--hldms-box-a)"],
	[372, 322, "var(--hldms-box-d)"],
	[60, 292, "var(--hldms-box-c)"],
	[144, 292, "var(--hldms-box-d)"],
	[312, 292, "var(--hldms-box-b)"],
	[100, 262, "var(--hldms-box-a)"],
];
const RIBS = CONTAINERS.map(([x, y]) =>
	Array.from(
		{ length: 9 },
		(_, index) => `M${x + 8 + index * 8} ${y + 4}v22`
	).join("")
).join("");

/** Flanges along the two penstocks. */
const FLANGES = Array.from({ length: 4 }, (_, index) => {
	const x = 1580 - index * 30;
	const y = 188 + index * 27;
	return `M${x - 6} ${y - 8}l12 14M${x + 4} ${y + 18}l12 14`;
}).join("");

/** Hazard chevrons along the quay edge. */
const QUAY = Array.from(
	{ length: 40 },
	(_, index) => `M${index * 40} 414l10-6h12l-10 6z`
).join("");

const LAMPS = [660, 760, 1100, 1200];

export function HldmsScene() {
	return (
		<>
			{/* Stars and long dusk clouds, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--hldms-star)" />
				<g fill="var(--hldms-cloud)">
					<rect height="12" rx="6" width="380" x="960" y="64" />
					<rect height="10" rx="5" width="240" x="1300" y="104" />
					<rect height="10" rx="5" width="260" x="820" y="150" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The low sun, sinking behind the right of the canyon. */}
				<g className="game-hero-only">
					<circle cx="1400" cy="132" fill="var(--hldms-halo)" r="84" />
					<circle cx="1400" cy="132" fill="var(--hldms-sun)" r="34" />
				</g>

				{/* Far hills, then the canyon walls either side of the dam. */}
				<path
					d="M0 300V250l120-14 120 10 140-22 140 10 80-20h660l60-30 80 10 80-24 70 8V300z"
					fill="var(--hldms-hill)"
				/>
				<path
					d="M0 334V264l90-10 80 6 90-18 100 6 110-22 90-10 46-48 14 166z"
					fill="var(--hldms-cliff)"
				/>
				<path
					d="M1254 334l-4-166 50-28 80 10 60-28 80 14 80-20v218z"
					fill="var(--hldms-cliff)"
				/>
				<path
					d="M1290 196h80M1400 176h100M1300 248h120M1450 226h120M120 290h110M330 270h120"
					stroke="var(--hldms-strata)"
					strokeWidth="5"
				/>

				{/* The penstocks running down the cliff to the powerhouse. */}
				<path
					d="M1610 170l-140 126M1610 198l-130 114"
					stroke="var(--hldms-pipe)"
					strokeWidth="14"
				/>
				<path
					d="M1608 164l-140 126M1608 192l-130 114"
					stroke="var(--hldms-pipe-light)"
					strokeWidth="3"
				/>
				<path d={FLANGES} stroke="var(--hldms-pipe-dark)" strokeWidth="4" />

				{/* The dam wall: lifts and joints in the concrete. */}
				<path d="M606 168h644l32 164H574z" fill="var(--hldms-dam)" />
				<path d="M1060 168h190l32 164h-210z" fill="var(--hldms-dam-dark)" />
				<path
					d="M600 200q330 18 656 0M594 236q336 20 668 0M588 272q342 22 680 0M582 306q348 22 692 0M700 168l-6 164M780 168l-4 164M1100 168l4 164M1180 168l8 164"
					fill="none"
					stroke="var(--hldms-joint)"
					strokeWidth="2"
				/>
				<path d="M596 158h664v12H596z" fill="var(--hldms-crest)" />
				<path
					d="M600 158v-10M640 158v-10M680 158v-10M720 158v-10M1140 158v-10M1180 158v-10M1220 158v-10M1256 158v-10M600 148h120M1140 148h116"
					stroke="var(--hldms-rail)"
					strokeWidth="2"
				/>

				{/* The gate tower on the crest. */}
				<path d="M1010 158v-46l30-12 30 12v46z" fill="var(--hldms-tower)" />
				<path d="M1040 100l30 12v46h-30z" fill="var(--hldms-tower-dark)" />
				<path
					d="M1022 124h12v14h-12zM1048 124h12v14h-12z"
					fill="var(--hldms-window)"
				/>

				{/* Lamps along the crest road. */}
				<path
					d="M660 148v-22M760 148v-22M1100 148v-22M1200 148v-22"
					stroke="var(--hldms-rail)"
					strokeWidth="2"
				/>
				<g className="game-pulse">
					{LAMPS.map((x) => (
						<g key={x}>
							<circle cx={x} cy="124" fill="var(--hldms-lamp-halo)" r="12" />
							<circle cx={x} cy="124" fill="var(--hldms-lamp)" r="3" />
						</g>
					))}
				</g>

				{/* The spillway: white water down the middle of the wall. */}
				<path d="M832 170h176l18 162H812z" fill="var(--hldms-dam-dark)" />
				<path d="M842 166q78-12 156 0l14 166H826z" fill="var(--hldms-spill)" />
				<path
					d="M858 182l-6 140M884 178l-4 150M912 176l-2 156M942 176v156M970 178l4 150M992 182l6 140"
					stroke="var(--hldms-spill-light)"
					strokeLinecap="round"
					strokeWidth="4"
				/>

				{/* The pool below the dam, and spray where the water lands. */}
				<path d="M560 352V326h740v26z" fill="var(--hldms-water)" />
				<path
					d="M600 338h60M720 344h90M1020 340h70M1160 346h60"
					stroke="var(--hldms-water-light)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<g className="game-drift" fill="var(--hldms-foam)">
					<circle cx="832" cy="326" r="16" />
					<circle cx="864" cy="316" r="20" />
					<circle cx="904" cy="320" r="24" />
					<circle cx="946" cy="314" r="20" />
					<circle cx="986" cy="322" r="18" />
					<circle cx="1018" cy="330" r="12" />
				</g>

				{/* The powerhouse at the foot of the penstocks. */}
				<path d="M1290 352v-70h196v70z" fill="var(--hldms-house)" />
				<path d="M1282 284h212v-10H1282z" fill="var(--hldms-house-dark)" />
				<path
					d="M1306 296h16v36h-16zM1338 296h16v36h-16zM1370 296h16v36h-16zM1402 296h16v36h-16zM1434 296h16v36h-16z"
					fill="var(--hldms-window)"
				/>

				{/* The yard. */}
				<path d="M0 440V350h1600v90z" fill="var(--hldms-ground)" />
				<path d="M0 350h1600v5H0z" fill="var(--hldms-ground-light)" />

				{/* The stockyard: containers under a gantry crane. */}
				{CONTAINERS.map(([x, y, fill]) => (
					<path d={`M${x} ${y}h80v30h-80z`} fill={fill} key={`${x}-${y}`} />
				))}
				<path
					d={RIBS}
					opacity="0.4"
					stroke="var(--hldms-rib)"
					strokeWidth="2"
				/>
				<g>
					<path
						d="M24 352l10-140h14l-4 140zM438 352l-6-140h14l8 140z"
						fill="var(--hldms-crane)"
					/>
					<path d="M10 212h480v-14H10z" fill="var(--hldms-crane)" />
					<path
						d="M10 198h40v14H10zM450 198h40v14h-40z"
						fill="var(--hldms-stripe)"
					/>
					<path d="M250 226h44v-14h-44z" fill="var(--hldms-crane-dark)" />
					<path d="M260 240h24v-14h-24z" fill="var(--hldms-cab)" />
					<path
						d="M262 240v30M282 240v30M240 270h64"
						stroke="var(--hldms-crane-dark)"
						strokeWidth="3"
					/>
				</g>

				{/* Pipe sections and drums waiting on the yard. */}
				<g fill="var(--hldms-pipe)">
					<circle cx="1094" cy="336" r="15" />
					<circle cx="1126" cy="336" r="15" />
					<circle cx="1158" cy="336" r="15" />
					<circle cx="1110" cy="310" r="15" />
					<circle cx="1142" cy="310" r="15" />
				</g>
				<g fill="var(--hldms-pipe-dark)">
					<circle cx="1094" cy="336" r="8" />
					<circle cx="1126" cy="336" r="8" />
					<circle cx="1158" cy="336" r="8" />
					<circle cx="1110" cy="310" r="8" />
					<circle cx="1142" cy="310" r="8" />
				</g>
				<path
					d="M508 352v-28h20v28zM534 352v-28h20v28z"
					fill="var(--hldms-drum)"
				/>
				<path d="M508 334h46v5h-46z" fill="var(--hldms-stripe)" />

				{/* Up front: the quay edge, bollards and a railing. */}
				<g fill="var(--hldms-front)">
					<path d="M0 440V408h1600v32z" />
					<path d="M134 408v-12q6-6 12 0v12zM700 408v-12q6-6 12 0v12zM1300 408v-12q6-6 12 0v12z" />
				</g>
				<path d={QUAY} fill="var(--hldms-stripe)" />
				<path
					d="M0 380h440M0 394h440M20 408v-28M120 408v-28M220 408v-28M320 408v-28M420 408v-28M1180 380h420M1180 394h420M1200 408v-28M1340 408v-28M1480 408v-28"
					stroke="var(--hldms-front)"
					strokeWidth="3"
				/>
			</svg>
		</>
	);
}
