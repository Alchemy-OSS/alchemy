import { Bridge, Palisade, Ruin, Spear } from "./aoc-parts";

/**
 * The backdrop of the Age of Chivalry page: an original flat illustration of
 * a highland moor in a fantasy middle age. Jagged peaks stand in the mist; a
 * broken keep on a crag flies a torn red pennant over the ruins; a stone
 * bridge of three arches with braziers crosses a cold river; standing stones
 * keep the left bank and a timber palisade with a gate tower the right, while
 * planted spears and round shields wait in the heather. Crows wheel overhead.
 * Colours are CSS variables (`--aoc-*` in themes/aoc.css): a grey, misty
 * morning, and a night lit by braziers and a fire in the ruin.
 */

const STARS = Array.from({ length: 30 }, (_, index) => ({
	r: index % 5 === 0 ? 1.5 : 1,
	x: (index * 433 + 53) % 1600,
	y: 10 + ((index * 149) % 170),
}));

const CROWS = [
	[860, 84],
	[900, 106],
	[948, 76],
	[1120, 120],
	[1160, 96],
];

const TUFTS = [40, 110, 190, 470, 540, 1130, 1210, 1290, 1530];

export function AocScene() {
	return (
		<>
			{/* Stars, the pale sun or moon, low cloud and the crows. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--aoc-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<circle cx="1390" cy="74" fill="var(--aoc-sun-halo)" r="56" />
				<circle cx="1390" cy="74" fill="var(--aoc-sun)" r="22" />
				<path
					d="M1200 112h240M1260 126h160M780 150h200M820 164h120"
					stroke="var(--aoc-cloud)"
					strokeLinecap="round"
					strokeWidth="10"
				/>
				<path
					className="game-drift"
					d={CROWS.map(([x, y]) => `M${x - 9} ${y - 3}q5-2 9 4q4-6 9-4`).join(
						""
					)}
					fill="none"
					stroke="var(--aoc-crow)"
					strokeLinecap="round"
					strokeWidth="2.5"
				/>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Jagged peaks with snow, and the mist below them. */}
				<path
					d="M0 440V236L80 222L150 230L230 214L300 220L380 204L450 212L540 198L620 186L700 146L780 170L860 122L940 152L1020 112L1100 140L1180 100L1260 132L1340 112L1420 150L1500 136L1600 160V440z"
					fill="var(--aoc-peak)"
				/>
				<path
					d="M680 156L700 146L718 156l-8 2-10-5-10 5zM842 130L860 122L880 132l-10 2-10-4-10 4zM1000 120L1020 112L1042 124l-10 0-10-4-12 4zM1162 108L1180 100L1200 110l-10 2-8-4-10 4zM1322 118L1340 112L1360 122l-8 1-10-4-10 4z"
					fill="var(--aoc-peak-snow)"
				/>
				<path
					d="M0 440V262c120-14 240-10 360-2s280 8 420-4 300-14 440-4 260 10 380 4V440z"
					fill="var(--aoc-moor-far)"
				/>
				<path
					d="M0 248c200-12 420-10 640-2s560 8 960-6v26c-400 12-740 6-960 2S200 262 0 272z"
					fill="var(--aoc-mist)"
				/>

				{/* The crag and the ruin on it. */}
				<Ruin />

				{/* The river, the bridge and the far bank. */}
				<path
					d="M500 342C580 320 660 300 720 288h160c60 12 140 32 200 54z"
					fill="var(--aoc-river)"
				/>
				<Bridge />

				{/* The near moor, standing stones, the palisade, the river. */}
				<path
					d="M0 440V336c160-8 320-6 480 4l80 4h480c120-8 300-14 560-10V440z"
					fill="var(--aoc-moor)"
				/>
				<path
					d="M250 340l6-50 18-4 6 54zM330 340v-58h15v58zM386 340v-58h15v58zM324 286h84v-14h-84zM440 342l4-36 14-2 4 38z"
					fill="var(--aoc-standing-stone)"
				/>
				<Palisade />
				<path
					d="M560 340h480c60 34 140 66 220 100H760c-40-36-110-70-200-100z"
					fill="var(--aoc-river)"
				/>
				<path
					d="M640 356h90M820 372h120M900 404h140M1040 360h60"
					stroke="var(--aoc-river-light)"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* Up front: heather, rocks, spears and shields, a cart wheel. */}
				<g fill="var(--aoc-heather)">
					{TUFTS.map((x) => (
						<path d={`M${x} 404c4-14 12-18 20-18s16 4 20 18z`} key={x} />
					))}
				</g>
				<path
					d="M0 440v-24c90-10 190-8 280 4s130 14 200 20zM1180 440c120-26 280-34 420-30v30z"
					fill="var(--aoc-front)"
				/>
				<path
					d="M500 440c10-20 40-28 70-20l30 20zM1060 440c14-16 44-22 70-12l18 12z"
					fill="var(--aoc-rock)"
				/>
				<Spear fill="var(--aoc-shield-a)" lean={18} x={170} />
				<Spear fill="var(--aoc-shield-b)" lean={-16} x={1470} />
				<circle
					cx="1250"
					cy="418"
					fill="none"
					r="22"
					stroke="var(--aoc-wheel)"
					strokeWidth="5"
				/>
				<path
					d="M1228 418h44M1250 396v44M1235 403l30 30M1265 403l-30 30"
					stroke="var(--aoc-wheel)"
					strokeWidth="3"
				/>
			</svg>
		</>
	);
}
