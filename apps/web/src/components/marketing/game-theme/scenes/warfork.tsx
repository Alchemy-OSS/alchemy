/**
 * The backdrop of the Warfork page: an original cel-shaded illustration of a
 * sky arena. Chamfered metal platforms float on thrusters among outlined
 * clouds; the big deck in the middle carries a jump pad and a spinning
 * powerup core, a boost arc with speed lines leaps to the next platform, and
 * small decks hang far off. Every shape has a heavy ink line. Colours are CSS
 * variables (`--wf-*` in themes/warfork.css): a bright cyan day, and a deep
 * blue night lit by neon.
 */

import { Cloud, Core, Crate, JumpPad, Platform } from "./warfork-parts";

const STARS = Array.from({ length: 38 }, (_, index) => {
	const x = (index * 199 + 71) % 1600;
	const y = 12 + ((index * 53) % 200);
	return `M${x} ${y}h3v3h-3z`;
}).join("");

/** Small far decks, each a chamfered slab with a stub below. */
function farDeck(x: number, y: number, w: number): string {
	return `M${x} ${y}l8-10h${w - 16}l8 10v12l-8 8H${x + 8}l-8-8zM${x + w * 0.4} ${y + 20}h${w * 0.2}l-4 12h${-w * 0.2 + 8}z`;
}

const FAR_DECKS = [
	farDeck(60, 252, 120),
	farDeck(380, 226, 90),
	farDeck(1040, 190, 110),
	farDeck(1460, 214, 100),
].join("");

/** Speed lines trailing the boost arc. */
const SPEED =
	"M1000 120h90M1030 140h70M1060 102h60M1240 176h70M1260 196h50M720 150h-70M700 170h-50";

export function WarforkScene() {
	return (
		<>
			{/* Stars and outlined clouds, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--wf-star)" />
				<Cloud s={1.3} x={980} y={100} />
				<Cloud s={0.9} x={1300} y={160} />
				<Cloud s={0.7} x={820} y={190} />
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Far decks and a low cloud bank. */}
				<path
					d={FAR_DECKS}
					fill="var(--wf-far)"
					stroke="var(--wf-far-line)"
					strokeLinejoin="round"
					strokeWidth="3"
				/>
				<path
					d="M-20 330q40-40 100-24 30-36 90-20 40-30 100 0 50-24 90 14 60-30 110 6 50-20 80 24 50-30 110 0 60-34 120 4 50-24 100 10 60-30 110 6 60-24 100 14 50-20 90 16 60-30 110 0 60-20 100 20 40-10 80 20v40H-20z"
					fill="var(--wf-cloud-bank)"
					stroke="var(--wf-cloud-line)"
					strokeLinejoin="round"
					strokeWidth="4"
				/>

				{/* The boost arc from the pad to the right platform. */}
				<path
					d="M664 220Q900 0 1250 230"
					fill="none"
					stroke="var(--wf-ink)"
					strokeLinecap="round"
					strokeWidth="14"
				/>
				<path
					d="M664 220Q900 0 1250 230"
					fill="none"
					stroke="var(--wf-trail)"
					strokeLinecap="round"
					strokeWidth="7"
				/>
				<path
					d={SPEED}
					stroke="var(--wf-speed)"
					strokeLinecap="round"
					strokeWidth="5"
				/>

				{/* Side platforms. */}
				<Platform depth={34} w={280} x={130} y={300} />
				<Platform depth={34} w={300} x={1170} y={262} />
				<Crate x={190} y={300} />
				<Crate x={236} y={300} />
				<JumpPad x={360} y={300} />
				<Crate x={1400} y={262} />
				<path
					d="M1230 262v-60h10v60zM1222 202h26v-14h-26z"
					fill="var(--wf-plate)"
					stroke="var(--wf-ink)"
					strokeLinejoin="round"
					strokeWidth="4"
				/>
				<circle cx="1235" cy="182" fill="var(--wf-cyan-halo)" r="20" />
				<circle cx="1235" cy="188" fill="var(--wf-cyan)" r="6" />

				{/* The main deck: jump pad and powerup core. */}
				<Platform depth={44} w={500} x={550} y={312} />
				<JumpPad x={660} y={312} />
				<Core x={880} y={312} />
				<path
					d="M760 312v-26h34v26zM1000 312v-18h30v18z"
					fill="var(--wf-plate-dark)"
					stroke="var(--wf-ink)"
					strokeLinejoin="round"
					strokeWidth="4"
				/>
				<path d="M766 294h22v6h-22z" fill="var(--wf-cyan)" />

				{/* Up front: the edge of a near deck, outlined, with a hazard stripe. */}
				<path
					d="M-10 450V404l30-24h420l26 24v46zM1180 450v-46l26-24h420v70z"
					fill="var(--wf-front)"
					stroke="var(--wf-ink)"
					strokeLinejoin="round"
					strokeWidth="5"
				/>
				<path
					d="M40 398h60l-10 12H30zM130 398h60l-10 12h-60zM220 398h60l-10 12h-60zM310 398h60l-10 12h-60zM1240 398h60l-10 12h-60zM1330 398h60l-10 12h-60zM1420 398h60l-10 12h-60zM1510 398h60l-10 12h-60z"
					fill="var(--wf-panel)"
				/>
				<Crate x={70} y={380} />
				<Crate x={1500} y={380} />
			</svg>
		</>
	);
}
