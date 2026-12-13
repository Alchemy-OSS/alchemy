/**
 * Pieces of the Rising World scene (scenes/rising-world.tsx): trees, the
 * timber-frame house going up in scaffolding, a mine in the hillside, a log
 * cabin and a rowing boat. Colours are `--rising-world-*` variables.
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

/** A broadleaf tree: a trunk and a crown of three rounds, lit on one side. */
export function Oak({
	scale = 1,
	x,
	y,
}: {
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path d="M-4 0v-40h8V0z" fill="var(--rising-world-trunk)" />
			<circle cx="-14" cy="-48" fill="var(--rising-world-leaf)" r="18" />
			<circle cx="14" cy="-50" fill="var(--rising-world-leaf)" r="18" />
			<circle cy="-68" fill="var(--rising-world-leaf)" r="20" />
			<circle cx="6" cy="-72" fill="var(--rising-world-leaf-light)" r="11" />
		</g>
	);
}

/** A slim spruce. */
export function Spruce({
	fill,
	scale = 1,
	x,
	y,
}: {
	fill: string;
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<path
			d="M0-90l12 26h-6l16 28h-7l17 36h-64l17-36h-7l16-28h-6z"
			fill={fill}
			transform={`translate(${x} ${y}) scale(${scale})`}
		/>
	);
}

/**
 * The timber-frame house going up on the rise: the left half framed and
 * filled, with a lit window and a door, the right half still bare posts and
 * rafters in scaffolding, and a hoist lifting the next beam.
 */
export function FrameHouse() {
	return (
		<g>
			<path d="M656 330v-12h228v12z" fill="var(--rising-world-stone)" />
			<path d="M660 318V250h110v68z" fill="var(--rising-world-plaster)" />
			<ellipse
				cx="690"
				cy="276"
				fill="var(--rising-world-glow-halo)"
				rx="34"
				ry="26"
			/>
			<path d="M680 268h20v16h-20z" fill="var(--rising-world-window)" />
			<path d="M730 318v-30h22v30z" fill="var(--rising-world-gate)" />
			<path d="M650 254l120-64v64z" fill="var(--rising-world-roof)" />
			<path
				d="M690 233h80M720 217h50M748 202h22"
				stroke="var(--rising-world-roof-dark)"
				strokeWidth="3"
			/>
			<path
				d="M660 318V250M716 318V250M770 318V190M826 318V250M880 318V250M656 250h228M656 284h228M660 318l56-34M770 284l56-34M826 318l54-34M770 190l120 64M800 206v48M830 222v32M860 238v16"
				stroke="var(--rising-world-beam)"
				strokeWidth="5"
			/>
			<path
				d="M898 330V196M934 330V196M886 290h56M886 250h56M886 212h56M898 290l36-40"
				stroke="var(--rising-world-beam)"
				strokeWidth="3"
			/>
			<path
				d="M884 290h60M884 250h60"
				stroke="var(--rising-world-plank)"
				strokeWidth="6"
			/>
			<path
				d="M630 330V176M630 180h72M630 214l30-34"
				fill="none"
				stroke="var(--rising-world-beam)"
				strokeWidth="5"
			/>
			<path d="M696 180v34" stroke="var(--rising-world-rope)" strokeWidth="2" />
			<path d="M676 214h40v8h-40z" fill="var(--rising-world-log)" />
		</g>
	);
}

/** A mine cut into a mound in the hillside: a timber portal and a rail. */
export function Mine({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M-90 10q30-64 90-66q60 2 90 66z"
				fill="var(--rising-world-hill)"
			/>
			<path d="M-22 0v-30q22-22 44 0V0z" fill="var(--rising-world-mine)" />
			<path
				d="M-28 2v-38M28 2v-38M-34-36h68"
				stroke="var(--rising-world-beam)"
				strokeWidth="6"
			/>
			<path
				d="M-12 0l-10 26M12 0l10 26M-16 10h32M-19 19h38"
				stroke="var(--rising-world-rail)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A log cabin with a stone chimney and a lit window. */
export function Cabin({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M34-74h14v40H34z" fill="var(--rising-world-stone-dark)" />
			<path d="M-50 0v-46h100V0z" fill="var(--rising-world-log)" />
			<path
				d="M-50-8h100M-50-17h100M-50-26h100M-50-35h100"
				stroke="var(--rising-world-log-dark)"
				strokeWidth="2"
			/>
			<ellipse
				cx="-20"
				cy="-24"
				fill="var(--rising-world-glow-halo)"
				rx="28"
				ry="20"
			/>
			<path d="M-30-34h20v16h-20z" fill="var(--rising-world-window)" />
			<path d="M10 0v-30h20V0z" fill="var(--rising-world-gate)" />
			<path d="M-62-44L0-80l62 36z" fill="var(--rising-world-roof)" />
			<path d="M0-80l62 36H30z" fill="var(--rising-world-roof-dark)" />
		</g>
	);
}

/** A rowing boat on the lake, with its oar shipped. */
export function Boat({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-36-8h72l-10 12h-52z" fill="var(--rising-world-log)" />
			<path d="M-36-8h72v3h-72z" fill="var(--rising-world-log-dark)" />
			<path
				d="M-20-12l44-6"
				stroke="var(--rising-world-beam)"
				strokeWidth="3"
			/>
		</g>
	);
}
