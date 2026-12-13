/**
 * The backdrop of the OpenArena page: an original flat illustration of the
 * inside of a gothic arena hall. Lancet windows glow in the far apse, ribbed
 * vaults spring from the piers of an arcade, a moat of molten rock runs
 * across the floor and a stone bridge leads to the teleporter ring standing on
 * its dais in the middle. Colours are CSS variables (`--oa-*` in
 * themes/openarena.css): the hall by day, and lit by lava and torches at night.
 */

import { Lancet, Pier, Teleporter, WallTorch } from "./openarena-parts";

const STARS = Array.from({ length: 40 }, (_, index) => {
	const x = (index * 193 + 61) % 1600;
	const y = 10 + ((index * 59) % 190);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const ARCADE_LEFT = [70, 230, 390, 550];
const ARCADE_RIGHT = [1050, 1210, 1370, 1530];

/** Pointed arches between neighbouring piers, as one stroke. */
function arches(piers: number[], top: number, rise: number): string {
	return piers
		.slice(1)
		.map((x, index) => {
			const from = piers[index];
			const mid = (from + x) / 2;
			return `M${from} ${top}Q${from} ${top - rise} ${mid} ${top - rise * 1.3}Q${x} ${top - rise} ${x} ${top}`;
		})
		.join("");
}

/** The ribs of the vault over the middle bay, springing from the piers. */
const RIBS =
	"M550 236Q560 110 800 66Q1040 110 1050 236M550 236Q680 120 800 104Q920 120 1050 236M620 236Q700 150 800 140Q900 150 980 236";

/** Cracks of light on the molten moat. */
const LAVA_LINES = Array.from({ length: 22 }, (_, index) => {
	const x = (index * 151 + 20) % 1600;
	const y = 380 + ((index * 13) % 18);
	return `M${x} ${y}h${30 + (index % 4) * 12}`;
}).join("");

const FLAGS = Array.from({ length: 16 }, (_, index) => {
	const x = index * 100 + (index % 2) * 24;
	return `M${x} 352h46v-4h-46z`;
}).join("");

export function OpenArenaScene() {
	return (
		<>
			{/* Stars and a violet nebula beyond the open roof. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--oa-star)" />
				<g className="game-drift" fill="var(--oa-nebula)">
					<ellipse cx="1220" cy="90" rx="240" ry="34" />
					<ellipse cx="1360" cy="130" rx="160" ry="22" />
					<ellipse cx="1040" cy="150" rx="140" ry="18" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The far wall: a low aisle wall and a tall apse in the middle. */}
				<path
					d="M0 360V250h560V200Q560 112 800 54Q1040 112 1040 200V224h560v136z"
					fill="var(--oa-wall-far)"
				/>
				<Lancet h={150} w={46} x={644} y={168} />
				<Lancet h={176} w={54} x={773} y={140} />
				<Lancet h={150} w={46} x={910} y={168} />
				<Lancet h={70} w={30} x={130} y={270} />
				<Lancet h={70} w={30} x={290} y={270} />
				<Lancet h={70} w={30} x={450} y={270} />
				<Lancet h={88} w={30} x={1120} y={246} />
				<Lancet h={88} w={30} x={1280} y={246} />
				<Lancet h={88} w={30} x={1440} y={246} />

				{/* The arcade and the ribbed vault. */}
				<path
					d={`${arches(ARCADE_LEFT, 250, 34)}${arches(ARCADE_RIGHT, 232, 42)}`}
					fill="none"
					stroke="var(--oa-rib)"
					strokeWidth="12"
				/>
				<path d={RIBS} fill="none" stroke="var(--oa-rib)" strokeWidth="10" />
				<path
					d="M792 58h16v18h-16zM794 96h12v14h-12z"
					fill="var(--oa-pier-light)"
				/>
				{ARCADE_LEFT.map((x) => (
					<Pier base={352} key={x} top={250} x={x} />
				))}
				{ARCADE_RIGHT.map((x) => (
					<Pier base={352} key={x} top={232} x={x} />
				))}
				<Pier base={352} top={236} x={620} />
				<Pier base={352} top={236} x={980} />
				<WallTorch x={310} y={300} />
				<WallTorch x={470} y={300} />
				<WallTorch x={1130} y={284} />
				<WallTorch x={1290} y={284} />

				{/* The floor and its molten moat, with a bridge to the dais. */}
				<path d="M0 352h1600v88H0z" fill="var(--oa-floor)" />
				<path d={FLAGS} fill="var(--oa-floor-light)" />
				<path d="M0 368h1600v40H0z" fill="var(--oa-lava)" />
				<path d="M0 368h1600v6H0z" fill="var(--oa-lava-dark)" />
				<path
					d={LAVA_LINES}
					stroke="var(--oa-lava-light)"
					strokeLinecap="round"
					strokeWidth="4"
				/>
				<rect fill="var(--oa-lava-glow)" height="90" width="1600" y="322" />
				<path d="M714 352h172l10 64H704z" fill="var(--oa-floor-light)" />
				<path
					d="M714 352h172v6H714zM730 372h140M724 392h152"
					stroke="var(--oa-floor-dark)"
					strokeWidth="4"
				/>
				<Teleporter x={800} y={352} />

				{/* Up front: the near edge of the floor and a stone balustrade. */}
				<g fill="var(--oa-front)">
					<path d="M0 440v-32h1600v32z" />
					<path d="M0 410V392h420v18zM1180 410v-18h420v18z" />
					<path d="M20 392v-30h18v30zM120 392v-30h18v30zM220 392v-30h18v30zM320 392v-30h18v30zM1262 392v-30h18v30zM1362 392v-30h18v30zM1462 392v-30h18v30zM1562 392v-30h18v30z" />
					<path d="M0 362h420v-10H0zM1180 362h420v-10h-420z" />
				</g>
				<path
					d="M420 408h760"
					stroke="var(--oa-lava-light)"
					strokeOpacity="0.6"
					strokeWidth="3"
				/>
			</svg>
		</>
	);
}
