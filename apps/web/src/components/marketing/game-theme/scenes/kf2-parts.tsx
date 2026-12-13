/**
 * Parts of the Killing Floor 2 scene: the lattice tower, Paris blocks with
 * mansard roofs, a fire in a top floor, and the lab pipework that runs
 * through the foreground. Colours are `--kf2-*` variables.
 */

const TOWER =
	"M690 352q46-70 66-108h88q20 38 66 108h-26q-30-50-84-52-54 2-84 52zM746 244h108v-10H746zM762 234l20-70h36l20 70zM774 164h52v-8h-52zM786 156l12-104h4l12 104zM799 52V22h2v30z";
const TOWER_GAPS =
	"M712 336l50-80M888 336l-50-80M740 296l40-50M860 296l-40-50M770 230l16-60M830 230l-16-60M778 230l36-60M822 230l-36-60M790 150l14-84M810 150l-14-84";

/** A Haussmann block: stone front, zinc mansard, dormers, chimney pots. */
export function Block({
	lit,
	top,
	w,
	x,
}: {
	lit: number;
	top: number;
	w: number;
	x: number;
}) {
	const cols = Math.floor((w - 16) / 30);
	let glass = "";
	let warm = "";
	let rails = "";
	for (let row = 0; row < 4; row += 1) {
		const y = top + 44 + row * 36;
		if (y > 330) {
			break;
		}
		rails += `M${x + 6} ${y + 26}h${w - 12}`;
		for (let col = 0; col < cols; col += 1) {
			const d = `M${x + 14 + col * 30} ${y}h14v22h-14z`;
			if ((col * 5 + row * 3 + lit) % 7 === 0) {
				warm += d;
			} else {
				glass += d;
			}
		}
	}
	let dormers = "";
	for (let col = 0; col < cols; col += 2) {
		const dx = x + 14 + col * 30;
		dormers += `M${dx} ${top + 26}v-14l7-6 7 6v14z`;
	}
	return (
		<g>
			<path d={`M${x} 356V${top + 30}h${w}V356z`} fill="var(--kf2-stone)" />
			<path
				d={`M${x - 4} ${top + 32}l10-32h${w - 12}l10 32z`}
				fill="var(--kf2-zinc)"
			/>
			<path
				d={`M${x + 10} ${top}v-14h8v14zM${x + w - 24} ${top}v-18h10v18z`}
				fill="var(--kf2-zinc-dark)"
			/>
			<path d={dormers} fill="var(--kf2-zinc-dark)" />
			<path d={glass} fill="var(--kf2-glass)" />
			<path d={warm} fill="var(--kf2-window)" />
			<path d={rails} stroke="var(--kf2-iron)" strokeWidth="3" />
			<path d={`M${x} ${top + 30}h${w}v5H${x}z`} fill="var(--kf2-stone-dark)" />
		</g>
	);
}

/** The lattice tower over the roofs. */
export function Tower() {
	return (
		<g>
			<path d={TOWER} fill="var(--kf2-tower)" />
			<path d={TOWER_GAPS} stroke="var(--kf2-tower-gap)" strokeWidth="2" />
			<circle cx="800" cy="24" fill="var(--kf2-beacon-halo)" r="16" />
			<circle cx="800" cy="24" fill="var(--kf2-beacon)" r="3" />
		</g>
	);
}

/** A fire in a top floor: glow, flames and a leaning smoke column. */
export function Fire({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<g className="game-drift" fill="var(--kf2-smoke)">
				<circle cx={x + 10} cy={y - 36} r="22" />
				<circle cx={x + 38} cy={y - 62} r="28" />
				<circle cx={x + 80} cy={y - 84} r="30" />
				<circle cx={x + 128} cy={y - 96} r="22" />
			</g>
			<ellipse
				className="game-pulse"
				cx={x}
				cy={y}
				fill="var(--kf2-fire-glow)"
				rx="90"
				ry="60"
			/>
			<path
				d={`M${x - 34} ${y + 14}q-6-30 14-46q-2 18 10 24q0-30 22-44q-4 26 12 34q8-14 6-26q20 22 6 58z`}
				fill="var(--kf2-fire)"
			/>
			<path
				d={`M${x - 18} ${y + 14}q0-18 12-26q2 12 10 14q4-14 14-20q2 18-4 32z`}
				fill="var(--kf2-fire-core)"
			/>
		</g>
	);
}

/** The lab pipework along the bottom: two runs, flanges, a valve and a tank. */
export function LabPipes() {
	return (
		<g>
			<path
				d="M0 410h420q30 0 30 30M1600 404h-380q-34 0-34 36"
				fill="none"
				stroke="var(--kf2-pipe)"
				strokeWidth="22"
			/>
			<path
				d="M0 410h420M1600 404h-380"
				fill="none"
				stroke="var(--kf2-pipe-light)"
				strokeWidth="5"
				transform="translate(0 -6)"
			/>
			<path
				d="M120 394h14v32h-14zM300 394h14v32h-14zM1300 388h14v32h-14zM1470 388h14v32h-14z"
				fill="var(--kf2-pipe-dark)"
			/>
			<path
				d="M206 410v-30M190 378h32"
				stroke="var(--kf2-pipe-dark)"
				strokeWidth="6"
			/>
			<circle
				cx="206"
				cy="376"
				fill="none"
				r="12"
				stroke="var(--primary)"
				strokeWidth="4"
			/>
			{/* A containment tank with a glowing window. */}
			<path d="M1490 440V318q0-18 40-18t40 18v122z" fill="var(--kf2-pipe)" />
			<path d="M1506 330h48v64h-48z" fill="var(--kf2-vial)" />
			<path
				d="M1506 330h48v64h-48z"
				fill="none"
				stroke="var(--kf2-pipe-dark)"
				strokeWidth="4"
			/>
			<path d="M1490 410h80v10h-80z" fill="var(--kf2-hazard)" />
		</g>
	);
}
