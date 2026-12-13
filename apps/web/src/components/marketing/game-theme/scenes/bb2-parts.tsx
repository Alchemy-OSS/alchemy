/**
 * Parts of the BrainBread 2 scene: the two rows of buildings running down to
 * the vanishing point, with boarded shop fronts and fire escapes, the crashed
 * city bus, burning barrels and sodium street lamps. Colours are `--bb2-*`
 * variables.
 */

interface Wall {
	bottom: (x: number) => number;
	top: (x: number) => number;
}

/** Edges of the two walls; both run towards the vanishing point at 800, 300. */
export const LEFT: Wall = {
	bottom: (x) => 440 - x * 0.175,
	top: (x) => 210 + x * 0.1125,
};
export const RIGHT: Wall = {
	bottom: (x) => 300 + (x - 800) * 0.175,
	top: (x) => 300 - (x - 800) * 0.325,
};

/** A quad on a wall between two x positions and two heights (0 top, 1 foot). */
function quad(wall: Wall, x1: number, x2: number, f1: number, f2: number) {
	const at = (x: number, f: number) =>
		Math.round(wall.top(x) + (wall.bottom(x) - wall.top(x)) * f);
	return `M${x1} ${at(x1, f1)}L${x2} ${at(x2, f1)}L${x2} ${at(x2, f2)}L${x1} ${at(x1, f2)}z`;
}

const ROWS: [number, number][] = [
	[0.08, 0.2],
	[0.28, 0.4],
	[0.48, 0.58],
];

/** The faces of one wall: brick, windows (some lit), sign band and boards. */
export function Street({
	bays,
	wall,
}: {
	bays: [number, number][];
	wall: Wall;
}) {
	const [x0] = bays[0];
	const x9 = bays.at(-1)?.[1] ?? x0;
	const near = x0 < 800 ? 0 : 1600;
	const far = x0 < 800 ? 600 : 1000;
	let dark = "";
	let lit = "";
	let boards = "";
	let planks = "";
	let signs = "";
	let piers = "";
	bays.forEach(([x1, x2], index) => {
		const gap = (x2 - x1) * 0.08;
		const mid = (x1 + x2) / 2;
		ROWS.forEach(([f1, f2], row) => {
			const d =
				quad(wall, x1, mid - gap, f1, f2) + quad(wall, mid + gap, x2, f1, f2);
			if ((index + row * 2) % 5 === 1) {
				lit += d;
			} else {
				dark += d;
			}
		});
		if (index % 2 === 1) {
			piers += quad(wall, x2 + gap, x2 + gap * 3, 0, 1);
		}
		signs += quad(wall, x1, x2, 0.64, 0.7);
		boards += quad(wall, x1, x2, 0.74, 0.97);
		planks += quad(wall, x1, x2, 0.8, 0.83) + quad(wall, x1, x2, 0.88, 0.91);
	});
	const edge = `M${near} ${wall.top(near)}L${far} ${wall.top(far)}L${far} ${wall.bottom(far)}L${near} ${wall.bottom(near)}z`;
	const cornice = quad(
		wall,
		Math.min(x0, x9) - 20,
		Math.max(x0, x9) + 20,
		0,
		0.04
	);
	return (
		<g>
			<path d={edge} fill="var(--bb2-brick)" />
			<path d={cornice} fill="var(--bb2-brick-dark)" />
			<path d={piers} fill="var(--bb2-brick-dark)" />
			<path d={dark} fill="var(--bb2-window)" />
			<path d={lit} fill="var(--bb2-window-lit)" />
			<path d={signs} fill="var(--bb2-sign)" />
			<path d={boards} fill="var(--bb2-board)" />
			<path d={planks} fill="var(--bb2-board-dark)" />
		</g>
	);
}

/** A fire escape on a facade: three landings and the stairs between. */
export function FireEscape({ x, y }: { x: number; y: number }) {
	const levels = [y, y + 30, y + 60];
	const landings = levels.map((ly) => `M${x} ${ly}h56`).join("");
	const rails = levels.map((ly) => `M${x} ${ly}v-12h56v12`).join("");
	return (
		<g fill="none" stroke="var(--bb2-iron)" strokeWidth="3">
			<path d={landings} strokeWidth="5" />
			<path d={rails} />
			<path d={`M${x + 6} ${y + 30}l44-30M${x + 6} ${y + 60}l44-30`} />
		</g>
	);
}

/** The crashed city bus, nosed into the street at a tilt. */
export function Bus() {
	return (
		<g transform="rotate(-4 800 330)">
			<path
				d="M606 362v-82q0-10 10-10h360q16 0 22 14l10 30v48z"
				fill="var(--bb2-bus)"
			/>
			<path d="M606 336h402v10H606z" fill="var(--bb2-bus-stripe)" />
			<path
				d="M626 282h50v34h-50zM690 282h50v34h-50zM754 282h50v34h-50zM818 282h50v34h-50zM882 282h50v34h-50z"
				fill="var(--bb2-bus-glass)"
			/>
			<path d="M946 282h30l18 34h-48z" fill="var(--bb2-bus-glass)" />
			<path d="M640 274h120v-4H640z" fill="var(--bb2-bus-stripe)" />
			<path
				d="M704 290l22 18M832 288l-16 22"
				stroke="var(--bb2-bus)"
				strokeWidth="3"
			/>
			<path d="M1000 352h14v10h-14z" fill="var(--bb2-lamp)" />
			<g fill="var(--bb2-tyre)">
				<circle cx="666" cy="362" r="18" />
				<circle cx="940" cy="362" r="18" />
			</g>
		</g>
	);
}

/** A burning oil drum. */
export function Barrel({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<ellipse
				className="game-pulse"
				cx={x}
				cy={y - 20}
				fill="var(--bb2-fire-glow)"
				rx="70"
				ry="54"
			/>
			<path
				d={`M${x - 18} ${y - 30}q-4-26 10-34q0 14 8 16q2-20 16-28q-4 20 4 28q6-8 4-16q12 18 0 34z`}
				fill="var(--bb2-fire)"
			/>
			<path d={`M${x - 20} ${y}v-36h40v36z`} fill="var(--bb2-drum)" />
			<path
				d={`M${x - 20} ${y - 26}h40M${x - 20} ${y - 12}h40`}
				stroke="var(--bb2-drum-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A sodium street lamp leaning out over the road. */
export function Lamp({ flip, x, y }: { flip: boolean; x: number; y: number }) {
	const s = flip ? -1 : 1;
	return (
		<g>
			<path
				d={`M${x + s * 40} ${y - 136}l${s * 70} 140h${-s * 90}z`}
				fill="var(--bb2-lamp-cone)"
			/>
			<path
				d={`M${x} ${y}v-140q0-8 ${s * 8}-8h${s * 34}`}
				fill="none"
				stroke="var(--bb2-iron)"
				strokeWidth="6"
			/>
			<path
				d={`M${x + s * 30} ${y - 140}h${s * 22}v8h${-s * 22}z`}
				fill="var(--bb2-lamp)"
			/>
		</g>
	);
}
