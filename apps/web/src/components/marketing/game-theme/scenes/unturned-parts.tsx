/**
 * Parts of the Unturned scene, all in flat low-poly facets: the red barn,
 * the silo, box pines, a boxy pickup, hay bales and the airdrop crate on its
 * parachute. Every object has a lit face and a shaded face. Colours are
 * `--unt-*` variables.
 */

/** A box pine: three stacked, shrinking blocks on a trunk. */
export function BoxPine({ s, x, y }: { s: number; x: number; y: number }) {
	const tiers = [0, 1, 2].map((tier) => {
		const w = (40 - tier * 11) * s;
		const h = 18 * s;
		const top = y - 12 * s - (tier + 1) * h;
		return { h, top, w };
	});
	return (
		<g>
			<path
				d={`M${x - 3 * s} ${y}v${-14 * s}h${6 * s}v${14 * s}z`}
				fill="var(--unt-trunk)"
			/>
			{tiers.map(({ h, top, w }) => (
				<g key={top}>
					<path
						d={`M${x - w / 2} ${top}h${w / 2}v${h}h${-w / 2}z`}
						fill="var(--unt-pine-light)"
					/>
					<path
						d={`M${x} ${top}h${w / 2}v${h}h${-w / 2}z`}
						fill="var(--unt-pine)"
					/>
				</g>
			))}
		</g>
	);
}

/** The barn: gambrel roof, front with white X doors, shaded side, hay loft. */
export function Barn() {
	return (
		<g>
			<path d="M780 330V236l90-14v108z" fill="var(--unt-barn-shade)" />
			<path d="M770 238l-30-46 110-12 34 42z" fill="var(--unt-roof-shade)" />
			<path d="M630 330V236h150v94z" fill="var(--unt-barn)" />
			<path d="M622 240l26-46h114l26 46z" fill="var(--unt-roof)" />
			<path d="M648 194l57-34 57 34z" fill="var(--unt-roof)" />
			<path d="M705 160l40-4 105 24-88 14z" fill="var(--unt-roof-shade)" />
			<path d="M685 206h40v26h-40z" fill="var(--unt-loft)" />
			<path
				d="M666 330v-62h78v62zM666 268l78 62M744 268l-78 62M705 268v62"
				fill="none"
				stroke="var(--unt-trim)"
				strokeWidth="5"
			/>
			<path d="M800 262h22v20h-22zM840 258h18v20h-18z" fill="var(--unt-loft)" />
		</g>
	);
}

/** The silo: a tall cylinder in two facets with a dome and bands. */
export function Silo() {
	return (
		<g>
			<path d="M884 330V168h30v162z" fill="var(--unt-silo)" />
			<path d="M914 330V168h26v162z" fill="var(--unt-silo-shade)" />
			<path d="M880 170l32-30 32 30z" fill="var(--unt-roof)" />
			<path d="M912 140l32 30h-32z" fill="var(--unt-roof-shade)" />
			<path
				d="M884 206h56M884 246h56M884 286h56"
				stroke="var(--unt-silo-band)"
				strokeWidth="4"
			/>
			<path d="M890 330v-150h4v150z" fill="var(--unt-silo-band)" />
		</g>
	);
}

/** A boxy pickup truck. */
export function Pickup() {
	return (
		<g>
			<path d="M1000 362v-36h44l14-24h54l8 24h20v36z" fill="var(--unt-car)" />
			<path d="M1000 326h140v8h-140z" fill="var(--unt-car-shade)" />
			<path
				d="M1062 322l10-16h18v16zM1096 322v-16h12l6 16z"
				fill="var(--unt-glass)"
			/>
			<path d="M1132 340h8v8h-8z" fill="var(--unt-lamp)" />
			<g fill="var(--unt-tyre)">
				<path d="M1014 362l6-11h16l6 11-6 11h-16zM1102 362l6-11h16l6 11-6 11h-16z" />
			</g>
		</g>
	);
}

/** A cube hay bale with its lit and shaded faces. */
export function Bale({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<path d={`M${x} ${y}v-26h30v26z`} fill="var(--unt-hay)" />
			<path d={`M${x + 30} ${y}v-26l10-6v26z`} fill="var(--unt-hay-shade)" />
			<path d={`M${x} ${y - 26}l10-6h30l-10 6z`} fill="var(--unt-hay-top)" />
		</g>
	);
}

/** The airdrop: a supply crate under a faceted parachute. */
export function Airdrop() {
	return (
		<g>
			<path d="M-46 0l14-22h64l14 22z" fill="var(--unt-chute)" />
			<path
				d="M-32-22h32V0h-46zM0-22h32l14 22H0z"
				fill="var(--unt-chute-shade)"
				opacity="0.5"
			/>
			<path
				d="M-46 0l34 44M46 0l-34 44M-16 0l4 44M16 0l-4 44"
				stroke="var(--unt-rope)"
				strokeWidth="1.5"
			/>
			<path d="M-14 44h28v24h-28z" fill="var(--unt-crate)" />
			<path d="M-14 52h28v4h-28z" fill="var(--unt-crate-band)" />
		</g>
	);
}
