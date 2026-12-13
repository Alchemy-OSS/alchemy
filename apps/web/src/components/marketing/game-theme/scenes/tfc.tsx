import { Lamp, merlons, Sentry, Supply } from "./tfc-parts";

/**
 * The backdrop of the Team Fortress Classic page: an original flat
 * illustration of two concrete forts facing each other across a canal in a
 * rocky canyon. A covered wooden bridge joins them in the middle, the far fort
 * has a red flag on its tower and a sentry gun on its wall, the near one a
 * blue flag, both have sniper decks, and a rocket's smoke trail arcs over the
 * water. Colours are CSS variables (`--tfc-*` in themes/tfc.css): a clear
 * noon, and a night with the slits and lamps lit.
 */

const STARS = Array.from({ length: 40 }, (_, index) => ({
	r: index % 4 === 0 ? 1.6 : 1,
	x: (index * 389 + 23) % 1600,
	y: 10 + ((index * 173) % 200),
}));

const POSTS = [530, 600, 670, 740, 860, 930, 1000, 1070];
const DECK_BOARDS = Array.from({ length: 30 }, (_, index) => 476 + index * 22)
	.map((x) => `M${x} 306v10`)
	.join("");
const TRAIL = [
	[742, 196, 7],
	[770, 178, 9],
	[802, 162, 10],
	[838, 148, 11],
	[876, 138, 12],
	[916, 130, 12],
	[956, 126, 11],
];
const ROCK_LINES =
	"M1180 150h80M1290 132h70M1240 196h60M880 262h70M700 276h50M980 230h60M1080 180h50";

export function TfcScene() {
	return (
		<>
			{/* Stars and fair-weather cloud, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--tfc-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<g fill="var(--tfc-cloud)">
					<path d="M960 120a26 26 0 0 1 44-18 34 34 0 0 1 62 6 22 22 0 0 1 28 12z" />
					<path d="M1300 70a20 20 0 0 1 34-14 28 28 0 0 1 50 4 18 18 0 0 1 24 10z" />
					<path d="M1180 210a18 18 0 0 1 30-12 24 24 0 0 1 44 4 16 16 0 0 1 20 8z" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<g className="game-hero-only">
					<circle cx="1050" cy="96" fill="var(--tfc-sun-halo)" r="58" />
					<circle cx="1050" cy="96" fill="var(--tfc-sun)" r="34" />
					<g fill="var(--tfc-sun-mark)">
						<circle cx="1040" cy="86" r="5" />
						<circle cx="1060" cy="104" r="7" />
					</g>
				</g>

				{/* The canyon walls, far and near, with their strata. */}
				<path
					d="M0 440V236l70-14 60 10 80-20 70 12 90-6 60 24 70-6 80 30 90 4 80-20 100 6 70-34 90-18 60-50 80-24 90 8 70-30 90 14 70-20 60 10 70-4V440z"
					fill="var(--tfc-rock-far)"
				/>
				<path
					d="M1600 440V120l-50 8-60-22-70 26-40 40-60 10-50 40-30 60h360z"
					fill="var(--tfc-rock)"
				/>
				<path
					d={ROCK_LINES}
					stroke="var(--tfc-rock-dark)"
					strokeLinecap="round"
					strokeWidth="4"
				/>

				{/* The near fort, in blue: a low block with a long sniper deck. */}
				<rect fill="var(--tfc-concrete)" height="126" width="470" y="218" />
				<path d={merlons(0, 470, 218)} fill="var(--tfc-concrete)" />
				<rect fill="var(--tfc-blue)" height="14" width="470" y="236" />
				<rect
					fill="var(--tfc-concrete-dark)"
					height="126"
					width="22"
					x="448"
					y="218"
				/>
				<rect
					fill="var(--tfc-window-halo)"
					height="36"
					rx="12"
					width="264"
					x="48"
					y="252"
				/>
				<rect fill="var(--tfc-slit)" height="14" width="240" x="60" y="263" />
				<path d="M52 277h256v7H52z" fill="var(--tfc-concrete-light)" />
				<path
					d="M330 344v-58a40 40 0 0 1 80 0v58z"
					fill="var(--tfc-blue-dark)"
				/>
				<path
					d="M346 344v-56M362 344v-62M378 344v-62M394 344v-56"
					stroke="var(--tfc-blue)"
					strokeWidth="3"
				/>
				<path d="M436 202v-34" stroke="var(--tfc-metal-dark)" strokeWidth="3" />
				<path d="M438 168h40l-10 10 10 10h-40z" fill="var(--tfc-blue)" />

				{/* The far fort, in red: a tall block, a tower and its flag. */}
				<rect
					fill="var(--tfc-concrete)"
					height="174"
					width="470"
					x="1130"
					y="170"
				/>
				<path d={merlons(1130, 1420, 170)} fill="var(--tfc-concrete)" />
				<rect
					fill="var(--tfc-concrete)"
					height="80"
					width="130"
					x="1440"
					y="90"
				/>
				<path d={merlons(1440, 1570, 90)} fill="var(--tfc-concrete)" />
				<rect
					fill="var(--tfc-concrete-dark)"
					height="254"
					width="18"
					x="1552"
					y="90"
				/>
				<rect fill="var(--tfc-red)" height="14" width="470" x="1130" y="190" />
				<rect
					fill="var(--tfc-window-halo)"
					height="34"
					rx="12"
					width="190"
					x="1300"
					y="220"
				/>
				<rect fill="var(--tfc-slit)" height="12" width="166" x="1312" y="231" />
				<path d="M1304 243h182v7h-182z" fill="var(--tfc-concrete-light)" />
				<rect fill="var(--tfc-slit)" height="22" width="16" x="1484" y="118" />
				<rect fill="var(--tfc-slit)" height="22" width="16" x="1514" y="118" />
				<path
					d="M1190 344v-62a40 40 0 0 1 80 0v62z"
					fill="var(--tfc-red-dark)"
				/>
				<path
					d="M1206 344v-60M1222 344v-66M1238 344v-66M1254 344v-60"
					stroke="var(--tfc-red)"
					strokeWidth="3"
				/>
				<path d="M1505 74V30" stroke="var(--tfc-metal-dark)" strokeWidth="3" />
				<path d="M1507 30h40l-10 10 10 10h-40z" fill="var(--tfc-red)" />
				<Sentry x={1230} y={170} />

				{/* The canal, its quays and the piers of the bridge. */}
				<rect
					fill="var(--tfc-concrete-light)"
					height="10"
					width="1600"
					y="336"
				/>
				<rect fill="var(--tfc-water)" height="56" width="1600" y="346" />
				<path
					d="M40 360h70M190 372h50M380 362h80M560 376h50M720 364h60M1040 376h56M1180 362h80M1360 374h60M1500 362h60"
					stroke="var(--tfc-water-light)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<path
					d="M770 384h60M790 392h24"
					stroke="var(--tfc-glint)"
					strokeLinecap="round"
					strokeWidth="2.5"
				/>
				<path
					d="M628 316h28v40h-28zM944 316h28v40h-28z"
					fill="var(--tfc-concrete-dark)"
				/>

				{/* The covered bridge. */}
				<path d="M470 306h660v12H470z" fill="var(--tfc-wood)" />
				<path d={DECK_BOARDS} stroke="var(--tfc-wood-dark)" strokeWidth="2" />
				<path
					d={POSTS.map((x) => `M${x} 306V270`).join("")}
					stroke="var(--tfc-wood-dark)"
					strokeWidth="8"
				/>
				<path
					d="M470 292h660M470 300h660"
					stroke="var(--tfc-wood-light)"
					strokeWidth="4"
				/>
				<path d="M500 270l300-40 300 40v8H500z" fill="var(--tfc-roof)" />
				<path
					d="M500 270l300-40 300 40"
					fill="none"
					stroke="var(--tfc-wood-dark)"
					strokeLinejoin="round"
					strokeWidth="5"
				/>
				<path d="M780 236h40v12h-40z" fill="var(--tfc-wood-light)" />
				<Lamp x={600} y={290} />
				<Lamp x={1000} y={290} />

				{/* A rocket's smoke trail over the water. */}
				<g className="game-drift" fill="var(--tfc-smoke)">
					{TRAIL.map(([x, y, r]) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<circle cx="968" cy="126" fill="var(--tfc-lamp)" r="5" />
				<path d="M972 124l22-4-20 12z" fill="var(--tfc-metal-dark)" />

				{/* Up front: the grassy bank, rocks and supplies. */}
				<path
					d="M0 440V398c140-6 300 6 460 0s340-10 520-4 300 6 420 0 140 2 200 4v42z"
					fill="var(--tfc-front)"
				/>
				<path
					d="M0 412c160-8 340 2 520-2s360-8 560-2 340 4 520 0v32H0z"
					fill="var(--tfc-grass)"
					opacity="0.45"
				/>
				<path
					d="M60 404l14-24 30-8 26 12 10 20zM1440 402l18-22 36-6 24 16 8 12zM700 410l10-14 24-4 16 10 6 8z"
					fill="var(--tfc-rock-dark)"
				/>
				<Supply band="var(--tfc-blue)" x={170} y={402} />
				<Supply band="var(--tfc-blue)" x={196} y={368} />
				<Supply band="var(--tfc-red)" x={1320} y={402} />
			</svg>
		</>
	);
}
