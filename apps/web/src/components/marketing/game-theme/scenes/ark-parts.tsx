/**
 * Pieces of the ARK scene (scenes/ark.tsx): the jungle, the palms, the
 * floating obelisks, a long-necked grazer, a thatched hut on stilts and a
 * supply crate under its beam. Colours are `--ark-*` variables.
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

const FROND = "M0 0q26-18 60 0q-12 0-20 7q-8-7-16-3q-10-6-24-4z";
const FROND_ANGLES = [-168, -136, -98, -54, -16, 22, 160];

/** A palm leaning over the beach, drawn around the foot of its trunk. */
export function Palm({
	flip,
	scale = 1,
	x,
	y,
}: {
	flip?: boolean;
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g
			transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}
		>
			<path
				d="M0 0q-4-60 22-118"
				fill="none"
				stroke="var(--ark-trunk)"
				strokeLinecap="round"
				strokeWidth="9"
			/>
			<path
				d="M-2-20h7M-1-44h7M3-68h7M9-92h7"
				stroke="var(--ark-trunk-dark)"
				strokeWidth="3"
			/>
			<g fill="var(--ark-palm)" transform="translate(22 -118)">
				{FROND_ANGLES.map((angle) => (
					<path d={FROND} key={angle} transform={`rotate(${angle})`} />
				))}
			</g>
			<path d="M22-118q22-14 52-4q-26-2-52 4z" fill="var(--ark-palm-light)" />
			<circle cx="20" cy="-112" fill="var(--ark-trunk-dark)" r="5" />
		</g>
	);
}

/** A fern of the jungle floor: long fronds fanned from one root. */
export function Fern({
	fill,
	flip,
	scale = 1,
	x,
	y,
}: {
	fill: string;
	flip?: boolean;
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<path
			d="M0 0q-30-10-62-2q30-12 56-8q-36-30-50-62q26 26 54 54q-6-40 6-76q4 40 2 72q16-36 46-56q-20 34-38 64q30-14 62-8q-34 6-60 22z"
			fill={fill}
			transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}
		/>
	);
}

type Tone = "blue" | "green" | "red";

/**
 * A floating obelisk: a dark monolith with a pointed foot, a band of light
 * round its middle and a beam rising from its tip to the top of the scene.
 */
export function Obelisk({
	scale = 1,
	tone,
	x,
	y,
}: {
	scale?: number;
	tone: Tone;
	x: number;
	y: number;
}) {
	const beam = Math.round((y - 6) / scale - 92);
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path
				d={`M-10-92L-2-${92 + beam}h4L10-92z`}
				fill={`var(--ark-beam-${tone})`}
			/>
			<circle fill={`var(--ark-halo-${tone})`} r="34" />
			<path d="M0-92l16 18v72l-16 42-16-42v-72z" fill="var(--ark-obelisk)" />
			<path d="M0-92l16 18v72l-16 42z" fill="var(--ark-obelisk-light)" />
			<path
				d="M-16-14h32v14h-32zM-10-52h20v6h-20zM-10 14h20v5h-20z"
				fill={`var(--ark-rune-${tone})`}
			/>
		</g>
	);
}

/** A long-necked grazer wading in the shallows, facing the land. */
export function Grazer({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M40-50q56 6 98 40q-50-14-98-20z" fill="var(--ark-beast)" />
			<path
				d="M-30-58q-26-46-32-104q0-10 12-12q14 0 14 10q4 50 30 92z"
				fill="var(--ark-beast)"
			/>
			<ellipse cx="-58" cy="-170" fill="var(--ark-beast)" rx="16" ry="9" />
			<path
				d="M-34-16h14v16h-14zM-8-12h12v12h-12zM22-14h14v14h-14zM44-16h12v16h-12z"
				fill="var(--ark-beast-dark)"
			/>
			<ellipse cx="6" cy="-38" fill="var(--ark-beast)" rx="52" ry="28" />
			<path
				d="M-42-26q46 20 96 0q-6 14-46 16q-36 0-50-16z"
				fill="var(--ark-beast-dark)"
			/>
			<path
				d="M-44-44q-12-52-20-112"
				fill="none"
				stroke="var(--ark-beast-light)"
				strokeLinecap="round"
				strokeWidth="3"
			/>
			<circle cx="-66" cy="-172" fill="var(--ark-ink)" r="2" />
		</g>
	);
}

/** A crested flyer gliding, wings spread. */
export function Flyer({
	scale = 1,
	x,
	y,
}: {
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<path
			d="M0 0l-30-10-16 4 20 2 20 8-6 4 12-2 12 2-6-4 20-8 20-2-16-4zM-2-2l-12-6 4 6z"
			fill="var(--ark-flyer)"
			transform={`translate(${x} ${y}) scale(${scale})`}
		/>
	);
}

/** Sharpened logs lashed in a row. */
export function Palisade({
	count,
	x,
	y,
}: {
	count: number;
	x: number;
	y: number;
}) {
	let d = "";
	for (let index = 0; index < count; index += 1) {
		d += `M${x + index * 14} ${y}v-44l6-10 6 10v44z`;
	}
	return (
		<g>
			<path d={d} fill="var(--ark-wood)" />
			<path
				d={`M${x - 4} ${y - 30}h${count * 14 + 6}M${x - 4} ${y - 12}h${count * 14 + 6}`}
				stroke="var(--ark-wood-dark)"
				strokeWidth="4"
			/>
		</g>
	);
}

/** The thatched hut on stilts, with its ladder and a lit doorway. */
export function Hut({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M-58 0v-56M58 0v-56M-20 0v-56M20 0v-56M-58-4l38-38M58-4l-38-38"
				stroke="var(--ark-wood-dark)"
				strokeWidth="6"
			/>
			<rect fill="var(--ark-wood)" height="10" width="140" x="-70" y="-62" />
			<rect fill="var(--ark-wood)" height="62" width="112" x="-56" y="-122" />
			<path
				d="M-42-122v62M-28-122v62M-14-122v62M14-122v62M28-122v62M42-122v62"
				opacity="0.5"
				stroke="var(--ark-wood-dark)"
				strokeWidth="2"
			/>
			<ellipse cx="0" cy="-90" fill="var(--ark-glow-halo)" rx="46" ry="34" />
			<rect fill="var(--ark-window)" height="46" width="26" x="-13" y="-108" />
			<rect fill="var(--ark-window)" height="16" width="18" x="28" y="-104" />
			<path d="M-86-118l86-62 86 62z" fill="var(--ark-thatch)" />
			<path d="M0-180l86 62h-40z" fill="var(--ark-thatch-dark)" />
			<path
				d="M-70-130l10 10M-50-144l8 12M-30-158l8 14M20-164l6 14M44-148l6 12M66-132l6 12"
				stroke="var(--ark-thatch-dark)"
				strokeWidth="3"
			/>
			<path
				d="M-8-52l-10 52M8-52l10 52M-14-40h24M-16-26h28M-18-12h32"
				stroke="var(--ark-wood-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A supply crate landed on the sand, its column of light rising into the sky. */
export function SupplyDrop({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-10-24L-22-360h44L10-24z" fill="var(--ark-drop-beam)" />
			<path d="M-3-24L-6-360h12L3-24z" fill="var(--ark-drop-core)" />
			<ellipse
				className="game-pulse"
				cy="-14"
				fill="var(--ark-drop-halo)"
				rx="44"
				ry="22"
			/>
			<path d="M-20 0v-26h40V0z" fill="var(--ark-crate)" />
			<path
				d="M-20-26l8-8h40l-8 8zM20 0v-26l8-8v26z"
				fill="var(--ark-crate-dark)"
			/>
			<path d="M-20-16h40v4h-40z" fill="var(--ark-drop-core)" />
		</g>
	);
}
