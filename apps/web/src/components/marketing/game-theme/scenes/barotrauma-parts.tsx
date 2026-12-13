/**
 * Parts of the Barotrauma scene: the cut-away submarine with its decks,
 * ladders, reactor, engine room and command deck, the sonar rings off its
 * nose, the ice ceiling and the far leviathan. Colours are `--baro-*`
 * variables.
 */

const HULL = "M500 270q0-70 80-74h460q86 6 90 74-4 68-90 72H580q-80-4-80-72z";
const TAIL = "M504 248l-52-14v72l52-14z";
const BLADES = "M440 270l-10-34h8l6 30zM440 270l-10 34h8l6-30z";
const TOWER = "M740 198v-34l14-10h112l14 10v34z";
const WALLS =
	"M520 266h596M600 210v112M690 210v52M700 270v52M820 210v112M940 210v52M960 270v52M1040 210v112";
const RUNGS = Array.from(
	{ length: 10 },
	(_, index) => `M886 ${214 + index * 11}h16`
).join("");
const PORTS = [560, 620, 680, 740, 860, 920, 980];

/** The submarine, cut open to show its rooms. */
export function Submarine() {
	return (
		<g>
			{/* Tail and screw. */}
			<path d={TAIL} fill="var(--baro-hull)" />
			<path d={BLADES} fill="var(--baro-hull-dark)" />
			<path d="M436 262h10v16h-10z" fill="var(--baro-hull-dark)" />

			{/* The hull, then its rooms. */}
			<path d={TOWER} fill="var(--baro-hull)" />
			<path
				d="M800 154v-26h4v26zM820 154v-16h4v16z"
				fill="var(--baro-hull-dark)"
			/>
			<path d={HULL} fill="var(--baro-hull)" />
			<path
				d="M520 270q0-56 66-60h448q70 4 74 60-4 54-74 56H586q-66-2-66-56z"
				fill="var(--baro-room)"
			/>
			{/* Lit rooms: crew deck, reactor, engine, command. */}
			<path
				d="M604 214h82v44h-82zM824 214h112v44H824z"
				fill="var(--baro-lit)"
			/>
			<path d="M704 274h112v46H704z" fill="var(--baro-reactor-glow)" />
			<circle cx="760" cy="296" fill="var(--baro-reactor)" r="14" />
			<path
				d="M752 280h16v32h-16z"
				fill="var(--baro-hull-dark)"
				opacity="0.5"
			/>
			<path d="M540 280h56v34h-56z" fill="var(--baro-engine)" />
			<path
				d="M548 290h40M548 298h40M548 306h40"
				stroke="var(--baro-hull-dark)"
				strokeWidth="3"
			/>
			<path d="M1044 214h40v104h-40z" fill="var(--baro-lit)" />
			<circle cx="1066" cy="248" fill="var(--baro-screen)" r="12" />
			<path d="M1066 248l10-8" stroke="var(--baro-room)" strokeWidth="2" />
			<path d={WALLS} stroke="var(--baro-hull)" strokeWidth="6" />
			<path d={RUNGS} stroke="var(--baro-rail)" strokeWidth="2.5" />
			<path
				d="M884 212v108M904 212v108"
				stroke="var(--baro-rail)"
				strokeWidth="3"
			/>
			{/* Pumps and ballast along the keel. */}
			<path
				d="M964 290h70v28h-70zM620 290h70v28h-70z"
				fill="var(--baro-tank)"
			/>
			<path
				d="M974 300h50M630 300h50"
				stroke="var(--baro-hull-dark)"
				strokeWidth="4"
			/>
			<path d="M580 342h460v6H580z" fill="var(--baro-rust)" />
			<g fill="var(--baro-port)">
				{PORTS.map((x) => (
					<circle cx={x} cy="334" key={x} r="3.5" />
				))}
			</g>
			<circle cx="1130" cy="270" fill="var(--baro-lamp)" r="6" />
		</g>
	);
}

/** Sonar rings sent out from the nose. */
export function Sonar() {
	return (
		<g
			className="game-pulse"
			fill="none"
			stroke="var(--baro-sonar)"
			strokeWidth="3"
		>
			<path d="M1150 220a60 60 0 0 1 0 100" />
			<path d="M1180 190a100 100 0 0 1 0 160" opacity="0.7" />
			<path d="M1214 160a140 140 0 0 1 0 220" opacity="0.4" />
		</g>
	);
}

/** Something huge and dim, far off in the water: a long finned body. */
export function Leviathan() {
	return (
		<path
			d="M1060 160q80-40 200-30t240 40q40 10 80-6-20 30-80 34-120 6-240-14t-200-24zM1200 150l40-36 20 30zM1340 166l30-40 16 40z"
			fill="var(--baro-beast)"
		/>
	);
}

const ICE = `M560 0H1600V40${Array.from(
	{ length: 26 },
	(_, index) => `L${1560 - index * 40} ${28 + ((index * 23) % 28)}`
).join("")}z`;
const ICE_LIT =
	"M640 0l40 22 60-8 40 14 50-28zM1040 0l30 18 70-6 60 16 40-28zM1400 0l30 14 50-4 40 12 30-22z";
const ICICLES =
	"M700 24l8 46 8-46zM860 24l6 38 6-38zM1010 24l9 54 9-54zM1180 24l6 36 6-36zM1320 24l8 50 8-50zM1470 24l6 36 6-36z";
const SHAFTS =
	"M980 50l-60 390h44l50-390zM1170 50l-20 390h60l-14-390zM1390 50l30 390h50l-56-390z";

/** The ice ceiling with its icicles, and light shafts coming down. */
export function IceCeiling() {
	return (
		<g>
			<path d={SHAFTS} fill="var(--baro-shaft)" />
			<path d={ICE} fill="var(--baro-ice)" />
			<path d={ICICLES} fill="var(--baro-ice)" />
			<path d={ICE_LIT} fill="var(--baro-ice-light)" />
		</g>
	);
}
