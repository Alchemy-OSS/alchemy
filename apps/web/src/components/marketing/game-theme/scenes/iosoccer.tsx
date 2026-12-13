/**
 * The backdrop of the IOSoccer page: an original flat illustration of a
 * football ground on match day. Past four floodlight masts and the big screen
 * a full stand shows its colours, a tifo raised behind the halfway line, and
 * the ball waits on the centre spot of a freshly mown pitch, goal at one end
 * and dugout at the other. Colours are CSS variables (`--ios-*` in
 * themes/iosoccer.css): a bright afternoon kick-off, and a floodlit night.
 */

const STARS = Array.from({ length: 36 }, (_, index) => {
	const x = (index * 211) % 1600;
	const y = 10 + ((index * 47) % 150);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** The crowd, a square per head, home end and away end apart. */
function crowd() {
	const home: string[] = [];
	const away: string[] = [];
	const plain: string[] = [];
	for (let row = 0; row < 7; row += 1) {
		for (let col = 0; col < 115; col += 1) {
			const x = 4 + col * 14 + (row % 2) * 7;
			if (x > 630 && x < 966) {
				continue;
			}
			const y = 234 + row * 9;
			const square = `M${x} ${y}h6v6h-6z`;
			const roll = (col * 7 + row * 13) % 10;
			if (x > 1240) {
				(roll < 7 ? away : plain).push(square);
			} else {
				(roll < 6 ? home : plain).push(square);
			}
		}
	}
	return { away: away.join(""), home: home.join(""), plain: plain.join("") };
}
const CROWD = crowd();

/** The tifo: broad diagonal bars in the home colours. */
const TIFO_BARS = Array.from({ length: 5 }, (_, index) => {
	const x = 634 + index * 66;
	return `M${x} 296l40-68h28l-40 68z`;
}).join("");

/** Mowing bands, wider as they come forward. */
const BANDS = [314, 322, 332, 344, 358, 374, 392, 412, 434, 460];
const STRIPES = BANDS.slice(0, -1)
	.filter((_, index) => index % 2 === 0)
	.map((top, index) => {
		const bottom = BANDS[index * 2 + 1] ?? 440;
		return `M0 ${top}H1600V${bottom}H0z`;
	})
	.join("");

const LINES =
	"M0 322H1600M800 322L800 440M1600 336h-120l-34 64h154M1600 328h-60l-14 24h74";
const NET = Array.from({ length: 7 }, (_, index) => {
	const x = 1478 + index * 18;
	return `M${x} 282v54M1478 ${286 + index * 8}h120`;
}).join("");

const FLOOD_LAMPS = "M-28-12h12v8h-12zM-8-12h12v8H-8zM12-12h12v8H12z";
const FLOOD_LAMPS_LOW = "M-28 0h12v8h-12zM-8 0h12v8H-8zM12 0h12v8H12z";

/** A floodlight mast with its bank of lamps. */
function Mast({ top, x }: { top: number; x: number }) {
	return (
		<g>
			<path
				d={`M${x - 360} 440L${x - 20} ${top + 8}h40L${x + 300} 440z`}
				fill="var(--ios-beam)"
			/>
			<path d={`M${x - 4} 300V${top}h8V300z`} fill="var(--ios-mast)" />
			<g transform={`translate(${x} ${top})`}>
				<rect
					fill="var(--ios-mast)"
					height="34"
					rx="3"
					width="64"
					x="-34"
					y="-18"
				/>
				<path d={FLOOD_LAMPS} fill="var(--ios-flood)" />
				<path d={FLOOD_LAMPS_LOW} fill="var(--ios-flood)" />
			</g>
		</g>
	);
}

/** Stars at night, clouds by day. */
function Sky() {
	return (
		<svg
			aria-hidden
			className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
			preserveAspectRatio="xMidYMin slice"
			viewBox="0 0 1600 440"
		>
			<path d={STARS} fill="var(--ios-star)" />
			<g className="game-drift" fill="var(--ios-cloud)">
				<rect height="24" rx="12" width="240" x="860" y="90" />
				<rect height="18" rx="9" width="120" x="920" y="74" />
				<rect height="20" rx="10" width="200" x="1300" y="126" />
			</g>
		</svg>
	);
}

/** The stand: roof, big screen, the crowd and its tifo. */
function Stand() {
	return (
		<g>
			<path d="M0 224V212Q800 164 1600 212v12z" fill="var(--ios-roof)" />
			<path d="M0 224h1600v4H0z" fill="var(--ios-roof-edge)" />
			<path
				d="M1200 196v-48h160v48zM1272 196v16h16v-16z"
				fill="var(--ios-mast)"
			/>
			<rect fill="var(--ios-screen)" height="38" width="148" x="1206" y="153" />
			<g fill="var(--ios-screen-light)">
				<rect height="12" width="40" x="1216" y="160" />
				<rect height="12" width="40" x="1304" y="160" />
				<rect height="8" width="108" x="1226" y="178" />
			</g>
			<path
				className="game-pulse"
				d="M1264 160h32v12h-32z"
				fill="var(--ios-screen-glow)"
			/>
			<rect fill="var(--ios-stand)" height="72" width="1600" y="228" />
			<path d={CROWD.plain} fill="var(--ios-crowd)" />
			<path d={CROWD.home} fill="var(--ios-home)" />
			<path d={CROWD.away} fill="var(--ios-away)" />
			<rect fill="var(--ios-home)" height="68" width="336" x="630" y="228" />
			<path d={TIFO_BARS} fill="var(--ios-home-alt)" />
			<path
				d="M0 262h630M966 262h634"
				stroke="var(--ios-stand-tier)"
				strokeWidth="3"
			/>
			<g fill="var(--ios-banner)">
				<rect height="10" width="90" x="120" y="286" />
				<rect height="10" width="70" x="1360" y="286" />
			</g>
		</g>
	);
}

export function IosoccerScene() {
	return (
		<>
			<Sky />
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<g className="game-hero-only">
					<circle cx="1420" cy="150" fill="var(--ios-halo)" r="96" />
					<circle cx="1420" cy="150" fill="var(--ios-sun)" r="40" />
				</g>

				<Stand />
				<Mast top={204} x={210} />
				<Mast top={104} x={700} />
				<Mast top={86} x={1080} />
				<Mast top={62} x={1520} />

				{/* The advertising boards, one panel lit up. */}
				<rect fill="var(--ios-board)" height="14" width="1600" y="300" />
				<g fill="var(--ios-led-a)">
					<rect height="8" width="150" x="40" y="303" />
					<rect height="8" width="150" x="540" y="303" />
					<rect height="8" width="150" x="1040" y="303" />
				</g>
				<g fill="var(--ios-led-b)">
					<rect height="8" width="150" x="290" y="303" />
					<rect height="8" width="150" x="1290" y="303" />
				</g>
				<rect
					className="game-pulse"
					fill="var(--ios-led-c)"
					height="8"
					width="150"
					x="790"
					y="303"
				/>

				{/* The pitch, its mowing bands and markings. */}
				<rect fill="var(--ios-pitch)" height="126" width="1600" y="314" />
				<path d={STRIPES} fill="var(--ios-pitch-light)" />
				<path
					d={LINES}
					fill="none"
					stroke="var(--ios-line)"
					strokeLinejoin="round"
					strokeWidth="4"
				/>
				<ellipse
					cx="800"
					cy="378"
					fill="none"
					rx="150"
					ry="36"
					stroke="var(--ios-line)"
					strokeWidth="4"
				/>

				{/* The goal at the far end. */}
				<path d={NET} stroke="var(--ios-net)" strokeWidth="1.5" />
				<path
					d="M1476 336v-56h126"
					fill="none"
					stroke="var(--ios-post)"
					strokeLinejoin="round"
					strokeWidth="6"
				/>

				{/* The dugout and a corner flag. */}
				<path d="M250 346v-26q0-14 14-14h184v40z" fill="var(--ios-dugout)" />
				<path d="M262 344v-24q0-6 6-6h172v30z" fill="var(--ios-dugout-glass)" />
				<path d="M276 344v-10h150v10z" fill="var(--ios-seat)" />
				<path d="M104 340v-38" stroke="var(--ios-post)" strokeWidth="3" />
				<path d="M106 302l20 6-20 6z" fill="var(--ios-flag)" />

				{/* The ball on the centre spot. */}
				<ellipse cx="804" cy="384" fill="var(--ios-shadow)" rx="20" ry="5" />
				<circle cx="800" cy="368" fill="var(--ios-ball)" r="15" />
				<path
					d="M800 362l5 4-2 6h-6l-2-6zM788 362l4 2v5l-5 1zM812 362l-4 2v5l5 1z"
					fill="var(--ios-ball-patch)"
				/>
				<path d="M795 380l5-4 5 4z" fill="var(--ios-ball-patch)" />

				{/* Up front: a pitch-side camera, cones and a bag of balls. */}
				<path d="M0 440v-18q400-10 800-6t800 6v18z" fill="var(--ios-front)" />
				<path
					d="M1180 424l14-40M1208 424l-14-40M1194 424v-40"
					stroke="var(--ios-mast)"
					strokeWidth="4"
				/>
				<path d="M1166 384v-26h52l14-8v34l-14-8v8z" fill="var(--ios-camera)" />
				<circle cx="1226" cy="372" fill="var(--ios-camera-lens)" r="5" />
				<path
					d="M560 424l8-22h6l8 22zM1046 424l8-22h6l8 22z"
					fill="var(--ios-cone)"
				/>
				<g fill="var(--ios-ball)">
					<circle cx="372" cy="414" r="11" />
					<circle cx="392" cy="416" r="11" />
					<circle cx="382" cy="398" r="11" />
				</g>
				<path
					d="M360 420q22-34 44 0M366 404h32M370 392l12 30"
					fill="none"
					stroke="var(--ios-net-bag)"
					strokeWidth="2"
				/>
			</svg>
		</>
	);
}
