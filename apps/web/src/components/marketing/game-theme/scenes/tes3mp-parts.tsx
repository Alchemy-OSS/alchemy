/**
 * Parts of the TES3MP scene: the great volcano with its ring of pylons, a
 * mushroom tower of the wizard lords, giant parasol fungi, a brass ruin of
 * the vanished dwarves, a silt strider, adobe houses and paper lanterns.
 * Colours are `--tes3mp-*` variables.
 */

const PYLONS = [660, 730, 800, 870, 940, 1010, 1080, 1150];

/** The volcano: cone, crater, lava runs, ash plume and the pylon ring. */
export function Volcano() {
	let pylons = "";
	for (const x of PYLONS) {
		pylons += `M${x - 4} 300l4-26 4 26z`;
	}
	return (
		<g>
			<path
				d="M520 304q200-90 330-166h110q130 76 330 166z"
				fill="var(--tes3mp-mountain)"
			/>
			<path
				d="M850 138h110l40 28q-90-14-190 0z"
				fill="var(--tes3mp-mountain-light)"
			/>
			<path
				d="M880 146q-10 40-40 70l6 2q30-30 40-70zM930 146q14 50 50 90l-6 2q-36-40-50-90z"
				fill="var(--tes3mp-lava)"
			/>
			<ellipse
				cx="905"
				cy="140"
				fill="var(--tes3mp-lava-glow)"
				rx="80"
				ry="30"
			/>
			<g className="game-drift" fill="var(--tes3mp-plume)">
				<circle cx="900" cy="116" r="26" />
				<circle cx="944" cy="92" r="32" />
				<circle cx="996" cy="72" r="34" />
				<circle cx="1056" cy="60" r="28" />
				<circle cx="1110" cy="54" r="20" />
			</g>
			<path d={pylons} fill="var(--tes3mp-pylon)" />
			<g className="game-pulse" fill="var(--tes3mp-ghost)">
				{PYLONS.map((x) => (
					<circle cx={x} cy="274" key={x} r="3" />
				))}
			</g>
		</g>
	);
}

/** A tower grown from one giant mushroom: stalk, three caps, lit windows. */
export function MushroomTower() {
	return (
		<g>
			<path
				d="M664 336q-10-90 14-180h28q-6 90 18 180z"
				fill="var(--tes3mp-stalk)"
			/>
			<path
				d="M700 156q-4 90 24 180h-12q-22-90-18-180z"
				fill="var(--tes3mp-stalk-shade)"
			/>
			<path d="M626 168q66-62 132 0q-66 18-132 0z" fill="var(--tes3mp-cap)" />
			<path
				d="M626 168q66 18 132 0l-6 8q-60 14-120 0z"
				fill="var(--tes3mp-gill)"
			/>
			<path
				d="M612 236q30-34 62 0q-30 10-62 0zM712 262q30-30 60 0q-30 10-60 0z"
				fill="var(--tes3mp-cap-light)"
			/>
			<path
				d="M684 196h8v12h-8zM690 232h8v12h-8zM682 276h8v12h-8zM694 306h8v12h-8z"
				fill="var(--tes3mp-window)"
			/>
			<path
				d="M672 236l-4 40M738 262l-6 40"
				stroke="var(--tes3mp-stalk-shade)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A giant parasol fungus: a thin bent stem under a flat cap. */
export function Parasol({ s, x, y }: { s: number; x: number; y: number }) {
	return (
		<g>
			<path
				d={`M${x - 4 * s} ${y}q${-6 * s} ${-50 * s} ${8 * s} ${-90 * s}h${8 * s}q${-12 * s} ${40 * s} ${-4 * s} ${90 * s}z`}
				fill="var(--tes3mp-stalk)"
			/>
			<path
				d={`M${x - 44 * s} ${y - 88 * s}q${48 * s} ${-36 * s} ${100 * s} 0q${-50 * s} ${10 * s} ${-100 * s} 0z`}
				fill="var(--tes3mp-parasol)"
			/>
			<path
				d={`M${x - 30 * s} ${y - 98 * s}q${10 * s} ${-8 * s} ${20 * s} ${-6 * s}`}
				fill="none"
				stroke="var(--tes3mp-parasol-light)"
				strokeWidth={4 * s}
			/>
		</g>
	);
}

/** The brass ruin: domed tower, side towers, a pipe arch and a sunk gear. */
export function DwemerRuin() {
	let teeth = "";
	for (let i = 0; i < 12; i += 1) {
		const a = (i / 12) * Math.PI * 2;
		const x = Math.round(1400 + Math.cos(a) * 40);
		const y = Math.round(298 + Math.sin(a) * 40);
		teeth += `M${x - 5} ${y - 5}h10v10h-10z`;
	}
	return (
		<g>
			<path
				d="M1250 320v-124h44v124zM1238 196q34-44 68 0z"
				fill="var(--tes3mp-brass)"
			/>
			<path d="M1276 320v-124h18v124z" fill="var(--tes3mp-brass-dark)" />
			<path d="M1260 180h24v-30h-4v24h-16z" fill="var(--tes3mp-brass-light)" />
			<path
				d="M1196 320v-70h30v70zM1192 250q19-24 38 0zM1318 320v-56h28v56zM1314 264q18-22 36 0z"
				fill="var(--tes3mp-brass)"
			/>
			<path
				d="M1226 270q60-40 92-6"
				fill="none"
				stroke="var(--tes3mp-brass-dark)"
				strokeWidth="8"
			/>
			<path
				d="M1262 216h20v18h-20zM1204 270h14v14h-14z"
				fill="var(--tes3mp-window)"
			/>
			<path d={teeth} fill="var(--tes3mp-brass-dark)" />
			<circle cx="1400" cy="298" fill="var(--tes3mp-brass)" r="40" />
			<circle cx="1400" cy="298" fill="var(--tes3mp-brass-dark)" r="12" />
			<g fill="var(--tes3mp-steam)">
				<circle cx="1340" cy="244" r="10" />
				<circle cx="1352" cy="226" r="14" />
				<circle cx="1372" cy="210" r="11" />
			</g>
		</g>
	);
}

/** A silt strider far off: four long legs under a domed shell. */
export function Strider() {
	return (
		<g>
			<path
				d="M440 316l20-80 4 2-18 78zM500 316l-20-80-4 2 18 78zM420 314l38-74 3 3-35 71zM520 314l-38-74-3 3 35 71z"
				fill="var(--tes3mp-strider)"
			/>
			<path
				d="M440 238q30-40 60 0q-10 14-30 14t-30-14z"
				fill="var(--tes3mp-strider)"
			/>
			<path d="M500 236l22-6-2 8z" fill="var(--tes3mp-strider)" />
		</g>
	);
}

/** Adobe houses with rounded corners and domed roofs. */
export function Adobe() {
	return (
		<g>
			<path
				d="M60 340v-50q0-10 10-10h76q10 0 10 10v50zM170 340v-62q0-10 10-10h70q10 0 10 10v62zM270 340v-40q0-8 8-8h52q8 0 8 8v40z"
				fill="var(--tes3mp-adobe)"
			/>
			<path
				d="M80 282q28-26 56 0zM190 270q30-28 60 0z"
				fill="var(--tes3mp-adobe-shade)"
			/>
			<path
				d="M78 300h14v18H78zM120 300h14v18h-14zM196 292h12v16h-12zM230 292h12v16h-12zM290 306h12v14h-12z"
				fill="var(--tes3mp-window)"
			/>
			<path d="M156 340v-28h14v28z" fill="var(--tes3mp-adobe-shade)" />
		</g>
	);
}

/** A paper lantern hung from a bent pole. */
export function Lantern({ x }: { x: number }) {
	return (
		<g>
			<path
				d={`M${x} 430v-80q0-12 16-14h22`}
				fill="none"
				stroke="var(--tes3mp-wood)"
				strokeWidth="5"
			/>
			<circle cx={x + 38} cy="356" fill="var(--tes3mp-lantern-glow)" r="26" />
			<path
				d={`M${x + 38} 336v6`}
				stroke="var(--tes3mp-wood)"
				strokeWidth="2"
			/>
			<ellipse
				cx={x + 38}
				cy="356"
				fill="var(--tes3mp-lantern)"
				rx="10"
				ry="14"
			/>
		</g>
	);
}
