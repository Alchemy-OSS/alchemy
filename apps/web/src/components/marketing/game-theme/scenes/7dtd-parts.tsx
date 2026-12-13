/**
 * Parts of the 7 Days to Die scene: the fortified farmhouse with its watch
 * platform and block walls, the rows of wooden spikes down the rise, a
 * minibike, dead trees and a burnt-out car. Colours are `--sdtd-*` variables.
 */

/** A row of sharpened stakes leaning out from the hill, from x1 to x2. */
function spikes(x1: number, x2: number, y: number, lean: number) {
	let d = "";
	for (let x = x1; x <= x2; x += 22) {
		d += `M${x} ${y}L${x + lean} ${y - 34}L${x + 10} ${y}z`;
	}
	return d;
}
export const SPIKES = [
	spikes(470, 640, 356, 14),
	spikes(960, 1130, 356, -14),
	spikes(520, 1080, 392, 10),
].join("");
const WIRE = Array.from(
	{ length: 26 },
	(_, index) => `M${480 + index * 24} 412a12 8 0 1 1 24 0`
).join("");
export function Wire() {
	return (
		<path d={WIRE} fill="none" stroke="var(--sdtd-iron)" strokeWidth="2" />
	);
}

const BLOCKS = Array.from({ length: 12 }, (_, index) => {
	const x = 626 + index * 30;
	return `M${x} 336v-36h28v36z`;
}).join("");
const PLANKS =
	"M716 236l52 10M716 252l52-8M830 236l50 10M830 250l50-6M720 292l44 6M836 290l42 6";

/** The farmhouse: block wall, boarded windows, roof, chimney and the tower. */
export function Farmhouse() {
	return (
		<g>
			{/* The watch platform on stilts, with its lamp. */}
			<path
				d="M932 300l8-120h6l-6 120zM996 300l-8-120h-6l6 120z"
				fill="var(--sdtd-wood-dark)"
			/>
			<path
				d="M938 270l52-40M990 270l-52-40M940 230l48-40M988 230l-48-40"
				stroke="var(--sdtd-wood-dark)"
				strokeWidth="3"
			/>
			<path d="M918 186h92v-8h-92z" fill="var(--sdtd-wood)" />
			<path
				d="M922 178v-26h4v26zM1002 178v-26h4v26zM922 158h84"
				fill="none"
				stroke="var(--sdtd-wood-dark)"
				strokeWidth="4"
			/>
			<path d="M912 152l52-26 52 26z" fill="var(--sdtd-roof)" />
			<ellipse cx="964" cy="166" fill="var(--sdtd-lamp-halo)" rx="26" ry="14" />
			<path d="M956 162h16v10h-16z" fill="var(--sdtd-lamp)" />

			{/* The house itself. */}
			<path d="M700 300V210h200v90z" fill="var(--sdtd-siding)" />
			<path
				d="M700 222h200M700 238h200M700 254h200M700 270h200M700 286h200"
				opacity="0.5"
				stroke="var(--sdtd-wood-dark)"
				strokeWidth="2"
			/>
			<path d="M688 212l112-56 112 56z" fill="var(--sdtd-roof)" />
			<path d="M856 186v-34h18v44z" fill="var(--sdtd-stone)" />
			<path
				d="M718 230h48v32h-48zM832 230h48v32h-48zM722 280h40v20h-40zM838 280h40v20h-40z"
				fill="var(--sdtd-window)"
			/>
			<path d={PLANKS} stroke="var(--sdtd-wood)" strokeWidth="7" />
			<path d="M786 300v-40h28v40z" fill="var(--sdtd-iron)" />

			{/* A wall of concrete blocks with a steel gate. */}
			<path d={BLOCKS} fill="var(--sdtd-stone)" />
			<path d="M780 336v-40h40v40z" fill="var(--sdtd-iron)" />
			<path
				d="M786 300v36M800 300v36M814 300v36"
				stroke="var(--sdtd-iron-light)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A bare dead tree. */
export function DeadTree({ flip, x }: { flip: boolean; x: number }) {
	const s = flip ? -1 : 1;
	return (
		<path
			d={`M${x} 440l4-120l${s * -40}-50l${s * 6}-4l${s * 38} 44l4-60l${s * -20}-30l${s * 6}-4l${s * 18} 26l6-40h6l-2 58l${s * 30}-36l${s * 6} 4l${s * -36} 50l-4 162z`}
			fill="var(--sdtd-front)"
		/>
	);
}

/** A burnt-out car hulk, low on its rims. */
export function Hulk() {
	return (
		<g>
			<path
				d="M1180 420v-26l20-4 22-26h96l26 26 30 6v24z"
				fill="var(--sdtd-rust)"
			/>
			<path
				d="M1230 388l14-18h30v18zM1284 388v-18h28l16 18z"
				fill="var(--sdtd-window)"
			/>
			<g fill="var(--sdtd-front)">
				<circle cx="1220" cy="422" r="15" />
				<circle cx="1330" cy="422" r="15" />
			</g>
		</g>
	);
}

/** A minibike parked by the gate. */
export function Minibike() {
	return (
		<g fill="none" stroke="var(--sdtd-iron)" strokeWidth="4">
			<circle cx="660" cy="330" r="10" />
			<circle cx="702" cy="330" r="10" />
			<path d="M660 330l14-20h20l8 20M694 310l-6-12h-8M674 314h24" />
		</g>
	);
}
