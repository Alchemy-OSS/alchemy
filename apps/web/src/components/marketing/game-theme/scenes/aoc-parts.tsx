/**
 * Pieces of the Age of Chivalry scene: the ruined keep on its crag, the stone
 * bridge with its braziers, a timber palisade, standing stones and planted
 * spears with shields. Colours are CSS variables (`--aoc-*` in
 * themes/aoc.css).
 */

/** The crag and the broken castle on it: a keep, two wall stubs, a pennant. */
export function Ruin() {
	return (
		<g>
			<path
				d="M850 304l34-62 40-32 34-22 52-4 40 18 30 38 30 64z"
				fill="var(--aoc-crag)"
			/>
			<path
				d="M1010 184l40 18 30 38 30 64h-64l-14-60z"
				fill="var(--aoc-crag-shade)"
			/>
			<path
				d="M900 216h82v-32l-6-4-6 6-8-8-10 6-8-4-10 8-8-2-6 6-8-4-12 6zM1034 204h70v-26l-10-6-8 8-12-6-10 8-10-6-10 4-10-4z"
				fill="var(--aoc-stone)"
			/>
			<path
				d="M978 206V124l8-6 6 8 8-14 10 10 6-6 8 4 12-6v96z"
				fill="var(--aoc-stone)"
			/>
			<path d="M1024 206v-92l12-6v98z" fill="var(--aoc-stone-shade)" />
			<path
				d="M994 160v-14a5 5 0 0 1 10 0v14zM1004 188v-12a5 5 0 0 1 10 0v12zM920 204v-12h4v12zM950 204v-12h4v12zM1060 196v-10h4v10z"
				fill="var(--aoc-lit)"
			/>
			<path d="M1032 110V78" stroke="var(--aoc-spear)" strokeWidth="3" />
			<path d="M1034 80l42 6-28 7 22 8-36-1z" fill="var(--aoc-pennant)" />
			<circle
				className="game-pulse"
				cx="1066"
				cy="198"
				fill="var(--aoc-fire-halo)"
				r="26"
			/>
			<path d="M1056 204l5-14 4 6 4-12 4 10 4-4 3 14z" fill="var(--aoc-fire)" />
		</g>
	);
}

/** A brazier on the parapet: an iron bowl on legs and its flame. */
function Brazier({ x }: { x: number }) {
	return (
		<g>
			<circle cx={x} cy={268} fill="var(--aoc-brazier-halo)" r="18" />
			<path
				d={`M${x - 6} 286l6-10 6 10M${x} 276v10`}
				stroke="var(--aoc-brazier)"
				strokeWidth="2.5"
			/>
			<path d={`M${x - 9} 276h18l-3-6h-12z`} fill="var(--aoc-brazier)" />
			<path
				d={`M${x - 6} 270c-2-8 4-10 4-16 2 4 4 6 4 2 4 4 6 10 4 14z`}
				fill="var(--aoc-flame)"
			/>
		</g>
	);
}

/** The stone bridge: three round arches, cutwaters and braziers on top. */
export function Bridge() {
	return (
		<g>
			<path
				d="M560 296h400v44h-20a50 34 0 0 0-100 0h-30a50 42 0 0 0-100 0h-30a50 34 0 0 0-100 0h-20z"
				fill="var(--aoc-bridge)"
			/>
			<path
				d="M556 296h408v-10H556zM680 340l15-22 15 22zM810 340l15-22 15 22z"
				fill="var(--aoc-bridge-shade)"
			/>
			<path
				d="M600 318h20M650 304h24M760 304h30M880 304h22M920 318h20"
				stroke="var(--aoc-bridge-shade)"
				strokeWidth="3"
			/>
			{[600, 760, 920].map((x) => (
				<Brazier key={x} x={x} />
			))}
		</g>
	);
}

/** Stakes of the palisade, as [x, height]. */
const STAKES = Array.from({ length: 27 }, (_, index) => [
	1160 + index * 13,
	44 + ((index * 17) % 13),
]);

/** A timber palisade with a gate tower flying a pennant. */
export function Palisade() {
	return (
		<g>
			<path
				d={STAKES.map(([x, h]) => `M${x} 338v-${h}l6-10 6 10v${h}z`).join("")}
				fill="var(--aoc-palisade)"
			/>
			<path d="M1160 314h352v6H1160z" fill="var(--aoc-palisade-dark)" />
			<path
				d="M1290 338V232M1350 338V232M1290 272h60M1290 300l60-28"
				stroke="var(--aoc-palisade-dark)"
				strokeWidth="6"
			/>
			<path
				d="M1282 236h76v-22h-76zM1276 216l44-22 44 22z"
				fill="var(--aoc-palisade)"
			/>
			<path d="M1300 232v-10h8v10zM1330 232v-10h8v10z" fill="var(--aoc-lit)" />
			<path d="M1320 194v-26" stroke="var(--aoc-spear)" strokeWidth="3" />
			<path d="M1322 170l30 6-30 8z" fill="var(--aoc-pennant)" />
		</g>
	);
}

/** A spear planted in the ground with a round shield leaning on it. */
export function Spear({
	fill,
	lean,
	x,
}: {
	fill: string;
	lean: number;
	x: number;
}) {
	return (
		<g>
			<path
				d={`M${x} 440L${x + lean} 290`}
				stroke="var(--aoc-spear)"
				strokeWidth="5"
			/>
			<path d={`M${x + lean - 6} 292l6-26 6 26z`} fill="var(--aoc-spear-tip)" />
			<circle
				cx={x - 10}
				cy="408"
				fill={fill}
				r="28"
				stroke="var(--aoc-shield-rim)"
				strokeWidth="5"
			/>
			<circle cx={x - 10} cy="408" fill="var(--aoc-shield-rim)" r="7" />
		</g>
	);
}
