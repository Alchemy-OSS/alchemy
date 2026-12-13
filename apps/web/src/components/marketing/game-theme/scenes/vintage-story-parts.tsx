/**
 * Pieces of the Vintage Story scene (scenes/vintage-story.tsx): a broken
 * tower of the old world, a wooden windmill, a thatched wattle-and-daub
 * cottage, a clay kiln, straw skeps, standing stones and the old machine
 * that still hums. Colours are `--vintage-story-*` variables.
 */

/** Repeatable scatter of stars, so the server and the browser draw the same sky. */
export function stars(count: number, seed: number, top: number, end: number) {
	// Park and Miller's generator: exact in doubles, the same in every engine.
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	const next = () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
	return Array.from({ length: count }, () => {
		const r = next() < 0.25 ? 1.8 : 1.1;
		const x = Math.round(next() * 1600);
		const y = Math.round(top + next() * (end - top));
		return { key: `${x}-${y}`, r, x, y };
	});
}

/** A point at `angle` (radians) on a circle of radius `r`, as SVG numbers. */
function polar(angle: number, r: number) {
	const x = Math.round(Math.cos(angle) * r * 10) / 10;
	const y = Math.round(Math.sin(angle) * r * 10) / 10;
	return `${x} ${y}`;
}

/** A toothed wheel as one path: `teeth` notches round a rim of radius `r`. */
export function gear(r: number, teeth: number) {
	const step = Math.PI / teeth;
	let d = "";
	for (let index = 0; index < teeth; index += 1) {
		const a = index * step * 2;
		const lead = index === 0 ? "M" : "L";
		d += `${lead}${polar(a, r + 6)}L${polar(a + step, r + 6)}`;
		d += `L${polar(a + step, r)}L${polar(a + step * 2, r)}`;
	}
	return `${d}z`;
}

/** A broken tower of the old world, ivy over its stones. */
export function Ruin({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M-40 0v-120l10-14 8 8 10-20 10 12 6-8 8 10 8 6v126z"
				fill="var(--vintage-story-ruin)"
			/>
			<path
				d="M-18-100h14v24h-14zM-24-50q12-18 24 0v50h-24z"
				fill="var(--vintage-story-ruin-dark)"
			/>
			<path d="M40 0v-60l14-8 10 10v58z" fill="var(--vintage-story-ruin)" />
			<path
				d="M-40-60q8 20 4 60M28-120q6 30-6 60"
				fill="none"
				stroke="var(--vintage-story-ivy)"
				strokeWidth="6"
			/>
		</g>
	);
}

const SAILS = [0, 90, 180, 270];

/** The windmill: a timber body on a stone footing, four lattice sails turning. */
export function Windmill({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-40 0v-30h80V0z" fill="var(--vintage-story-stone)" />
			<path
				d="M-40-16h80M-20-30v14M10-30v14M-6-16V0M24-16V0"
				stroke="var(--vintage-story-stone-dark)"
				strokeWidth="2"
			/>
			<path d="M-30-30l8-120h44l8 120z" fill="var(--vintage-story-timber)" />
			<path d="M8-150h14l8 120H14z" fill="var(--vintage-story-timber-dark)" />
			<path
				d="M-28-60h56M-26-90h52M-24-120h48"
				stroke="var(--vintage-story-timber-dark)"
				strokeWidth="3"
			/>
			<path d="M-10-30v-28h20v28z" fill="var(--vintage-story-door)" />
			<path d="M-6-104h12v14h-12z" fill="var(--vintage-story-window)" />
			<path d="M-38-148l38-30 38 30z" fill="var(--vintage-story-thatch)" />
			<g transform="translate(0 -158)">
				<g className="game-sweep" style={{ animationDuration: "14s" }}>
					{SAILS.map((angle) => (
						<g key={angle} transform={`rotate(${angle})`}>
							<path
								d="M0 0v-112"
								stroke="var(--vintage-story-timber-dark)"
								strokeWidth="5"
							/>
							<path d="M4-30h22v-80H4z" fill="var(--vintage-story-sail)" />
							<path
								d="M4-50h22M4-70h22M4-90h22M15-30v-80"
								stroke="var(--vintage-story-timber-dark)"
								strokeWidth="2"
							/>
						</g>
					))}
				</g>
				<circle fill="var(--vintage-story-timber-dark)" r="7" />
			</g>
		</g>
	);
}

/** A cottage of wattle and daub in a timber frame, under a deep thatch. */
export function Cottage({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M40-120h18v50H40z" fill="var(--vintage-story-stone-dark)" />
			<path d="M-70 0v-62h140V0z" fill="var(--vintage-story-daub)" />
			<path
				d="M-70-62h140M-70-2h140M-66-62V0M-20-62V0M20-62V0M66-62V0M-66-2l46-60M20-62l46 60"
				stroke="var(--vintage-story-timber-dark)"
				strokeWidth="5"
			/>
			<ellipse
				cx="-42"
				cy="-32"
				fill="var(--vintage-story-glow-halo)"
				rx="30"
				ry="22"
			/>
			<path d="M-52-42h20v18h-20z" fill="var(--vintage-story-window)" />
			<path d="M-10 0v-40h20V0z" fill="var(--vintage-story-door)" />
			<path
				d="M-92-56q10-50 92-74q82 24 92 74z"
				fill="var(--vintage-story-thatch)"
			/>
			<path
				d="M0-130q82 24 92 74H52q-6-44-52-74z"
				fill="var(--vintage-story-thatch-dark)"
			/>
			<path
				d="M-80-62q30-6 60 0M-40-96q30-8 60 0M20-62q34-6 64 0"
				fill="none"
				stroke="var(--vintage-story-thatch-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A clay kiln: a domed furnace with a mouth that glows. */
export function Kiln({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle cy="-16" fill="var(--vintage-story-fire-glow)" r="40" />
			<path
				d="M-26 0q-4-44 16-60h20q20 16 16 60z"
				fill="var(--vintage-story-clay)"
			/>
			<path
				d="M10-60q20 16 16 60H8q8-30 2-60z"
				fill="var(--vintage-story-clay-dark)"
			/>
			<path d="M-10 0v-16q10-10 20 0V0z" fill="var(--vintage-story-fire)" />
			<path d="M-4 0v-10q4-4 8 0V0z" fill="var(--vintage-story-fire-core)" />
		</g>
	);
}

/** A tall clay storage vessel. */
export function Vessel({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M-8-36h16v4q14 8 12 20Q18 0 8 0H-8q-10 0-12-12-2-12 12-20z"
				fill="var(--vintage-story-clay)"
			/>
			<path
				d="M-18-18h36"
				stroke="var(--vintage-story-clay-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A straw beehive skep on its bench. */
export function Skep({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-22 0v-10h44V0z" fill="var(--vintage-story-timber)" />
			<path d="M-18-10q0-34 18-34t18 34z" fill="var(--vintage-story-straw)" />
			<path
				d="M-17-18h34M-15-26h30M-11-34h22"
				stroke="var(--vintage-story-thatch-dark)"
				strokeWidth="2"
			/>
			<path d="M-4-10v-6h8v6z" fill="var(--vintage-story-door)" />
		</g>
	);
}

const MACHINE_GEAR = gear(22, 10);

/**
 * The old machine: a rusted frame round a ring that still glows, a gear
 * fused to its side. It hums at night.
 */
export function Machine({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<ellipse cy="-50" fill="var(--vintage-story-rift-halo)" rx="64" ry="56" />
			<path d="M-46 0l10-90h72l10 90z" fill="var(--vintage-story-rust)" />
			<path d="M20-90h16l10 90H28z" fill="var(--vintage-story-rust-dark)" />
			<circle cy="-50" fill="var(--vintage-story-rust-dark)" r="30" />
			<circle cy="-50" fill="var(--vintage-story-rift)" r="18" />
			<path
				d={MACHINE_GEAR}
				fill="var(--vintage-story-gear)"
				transform="translate(-44 -78)"
			/>
			<circle cx="-44" cy="-78" fill="var(--vintage-story-gear-dark)" r="8" />
			<path
				d="M-40-90h80M-30-100h60"
				stroke="var(--vintage-story-rust-dark)"
				strokeWidth="5"
			/>
		</g>
	);
}

/** A woven wattle fence: stakes with withies run between them. */
export function Wattle({
	width,
	x,
	y,
}: {
	width: number;
	x: number;
	y: number;
}) {
	let stakes = "";
	for (let at = 0; at <= width; at += 24) {
		stakes += `M${x + at} ${y}v-32`;
	}
	return (
		<g>
			<path
				d={stakes}
				stroke="var(--vintage-story-timber-dark)"
				strokeWidth="4"
			/>
			<path
				d={`M${x} ${y - 10}h${width}M${x} ${y - 18}h${width}M${x} ${y - 26}h${width}`}
				stroke="var(--vintage-story-withy)"
				strokeWidth="4"
			/>
		</g>
	);
}

/** A ring of standing stones on the hill, one pair capped by a lintel. */
export function Stones({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<g fill="var(--vintage-story-stone)">
				<path d="M0 0l2-40 12-4 4 44z" />
				<path d="M34 0l2-52h16l2 52zM74 0l2-52h16l2 52zM32-52h64v-10H32z" />
				<path d="M112 0l4-34 12-2 2 36z" />
				<path d="M146 0l2-26 10-2 2 28z" />
			</g>
			<path
				d="M14 0l-4-44h4l4 44zM50 0l-2-52h4l2 52zM90 0l-2-52h4l2 52z"
				fill="var(--vintage-story-stone-dark)"
			/>
		</g>
	);
}

const BIG_GEAR = gear(58, 18);

/** A great teal gear of the old world, half sunk in the meadow. */
export function SunkGear({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d={BIG_GEAR} fill="var(--vintage-story-gear)" />
			<circle fill="var(--vintage-story-gear-dark)" r="44" />
			<circle fill="var(--vintage-story-gear)" r="34" />
			<path
				d="M0-34V34M-34 0H34M-24-24l48 48M24-24l-48 48"
				stroke="var(--vintage-story-gear-dark)"
				strokeWidth="8"
			/>
			<circle fill="var(--vintage-story-gear-dark)" r="12" />
			<path
				d="M-52-30q8-6 14 0M30-50q8 2 10 10"
				fill="none"
				stroke="var(--vintage-story-rust)"
				strokeLinecap="round"
				strokeWidth="5"
			/>
		</g>
	);
}
