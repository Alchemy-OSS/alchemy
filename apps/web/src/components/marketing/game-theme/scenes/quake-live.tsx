/**
 * The backdrop of the Quake Live page: an original flat illustration of an
 * arena of stone isles hanging in a void. The main deck in the middle carries
 * a gothic arch hung with banners, a lit jump pad and an item on its plinth;
 * side isles with braziers and far rocks with ruined towers drift around it,
 * and a red fog rolls below. Colours are CSS variables (`--ql-*` in
 * themes/quake-live.css): a pale day void, and a black night lit red.
 */

import {
	Arch,
	Banner,
	Brazier,
	Isle,
	JumpPad,
	Pedestal,
} from "./quake-live-parts";

const STARS = Array.from({ length: 46 }, (_, index) => {
	const x = (index * 211 + 37) % 1600;
	const y = 12 + ((index * 67) % 210);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** A far rock carrying two broken columns, as one path. */
function farRock(x: number, y: number, w: number): string {
	const columns = `M${x + w * 0.2} ${y}v-26h12v26zM${x + w * 0.62} ${y}v-14h12v14z`;
	return `M${x} ${y}h${w}l${-w * 0.08} ${w * 0.1}l${-w * 0.16} ${w * 0.05}l${-w * 0.14} ${w * 0.14}l${-w * 0.16} ${-w * 0.09}l${-w * 0.18} ${w * 0.05}l${-w * 0.28} ${-w * 0.25}z${columns}`;
}

const FAR = [
	farRock(120, 262, 150),
	farRock(440, 240, 110),
	farRock(1020, 206, 130),
	farRock(1470, 236, 120),
].join("");

/** The jump from the pad to the right isle. */
const ARC = "M620 210Q820 -40 1210 248";

export function QuakeLiveScene() {
	return (
		<>
			{/* Stars and long wisps of the void, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--ql-star)" />
				<g fill="var(--ql-cloud)">
					<rect height="14" rx="7" width="460" x="880" y="54" />
					<rect height="10" rx="5" width="300" x="1180" y="88" />
					<rect height="12" rx="6" width="340" x="760" y="132" />
				</g>
				<circle cx="1330" cy="118" fill="var(--ql-moon-halo)" r="64" />
				<circle cx="1330" cy="118" fill="var(--ql-moon)" r="30" />
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Far rocks with ruined towers, and the haze between them. */}
				<path d={FAR} fill="var(--ql-far)" />
				<path
					d="M1200 268h220l-40 46-50 30-40-34-50 10zM1250 268v-76l18-22 18 22v76zM1330 268v-54l14-16 14 16v54z"
					fill="var(--ql-far-light)"
				/>
				<g fill="var(--ql-fog-far)">
					<rect height="40" rx="20" width="900" x="-100" y="300" />
					<rect height="34" rx="17" width="900" x="800" y="310" />
				</g>

				{/* The side isles. */}
				<Isle depth={96} w={300} x={110} y={294} />
				<Isle depth={110} w={310} x={1180} y={284} />
				<path
					d="M180 294v-62h22v62zM176 232h30v-8h-30zM360 294v-36l10-8 12 8v36zM1250 284v-80h24v80zM1246 204h32v-8h-32zM1420 284v-46h22v46z"
					fill="var(--ql-stone)"
				/>
				<path
					d="M196 294v-62h6v62zM1268 284v-80h6v80z"
					fill="var(--ql-stone-dark)"
				/>
				<Brazier x={300} y={294} />
				<Brazier x={1350} y={284} />
				<Banner h={96} x={1295} y={186} />

				{/* The flight from the pad. */}
				<path
					d={ARC}
					fill="none"
					stroke="var(--ql-trail)"
					strokeDasharray="4 14"
					strokeLinecap="round"
					strokeWidth="5"
				/>

				<g fill="var(--ql-fog)">
					<rect height="36" rx="18" width="760" x="-60" y="352" />
					<rect height="30" rx="15" width="700" x="1000" y="344" />
				</g>

				{/* The main deck: arch, banners, pad, plinth and steps. */}
				<Isle depth={150} w={540} x={530} y={318} />
				<path
					d="M560 318v-10h40v10zM1000 318v-10h40v10zM570 308v-8h20v8zM1010 308v-8h20v8z"
					fill="var(--ql-stone-light)"
				/>
				<Arch base={318} x={680} />
				<Banner h={118} x={692} y={158} />
				<Banner h={118} x={876} y={158} />
				<path
					d="M772 318h56v-8h-56zM784 310h32v-8h-32z"
					fill="var(--ql-stone-dark)"
				/>
				<JumpPad x={620} y={318} />
				<Pedestal x={1000} y={308} />
				<Brazier x={556} y={308} />
				<Brazier x={1044} y={308} />

				{/* Red fog rolling under the decks. */}
				<g fill="var(--ql-fog-near)">
					<rect height="44" rx="22" width="820" x="380" y="388" />
					<rect height="40" rx="20" width="520" x="-80" y="400" />
					<rect height="40" rx="20" width="560" x="1180" y="396" />
				</g>

				{/* Up front: a broken stone ledge and its railing. */}
				<g fill="var(--ql-front)">
					<path d="M0 440V410l70-8 30 6h120l26-10 64 4 20 14v34zM1330 440v-28l40-12h90l20 8 60-6 60 8v30z" />
					<path d="M40 404v-46h12v46zM150 408v-38h12v38zM1400 400v-50h12v50zM1520 402v-40h12v40z" />
				</g>
				<path
					d="M46 362q52 22 110 12M1406 354q58 24 120 12"
					fill="none"
					stroke="var(--ql-front)"
					strokeWidth="4"
				/>
				<path
					d="M40 356h12v4h-12zM1400 348h12v4h-12z"
					fill="var(--ql-rail-light)"
				/>
			</svg>
		</>
	);
}
