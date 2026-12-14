/**
 * Parts of the OpenTTD scene: isometric-looking houses and trees, the brick
 * viaduct, the steam train on it, a bus and a lorry, the coal mine and the
 * power station. Colours are `--openttd-*` variables.
 */

/** A town house drawn with a lit front, a shaded side and a gabled roof. */
export function House({
	h,
	roof,
	w,
	x,
	y,
}: {
	h: number;
	roof: string;
	w: number;
	x: number;
	y: number;
}) {
	const d = Math.round(w * 0.5);
	const r = Math.round(w * 0.45);
	const top = y - h;
	return (
		<g>
			<path d={`M${x} ${y}V${top}h${w}V${y}z`} fill="var(--openttd-wall)" />
			<path
				d={`M${x + w} ${y}V${top}l${d} ${-d / 2}V${y - d / 2}z`}
				fill="var(--openttd-wall-shade)"
			/>
			<path
				d={`M${x + w / 2} ${top - r}l${d} ${-d / 2}l${w / 2 + 3} ${r}l${-d} ${d / 2}z`}
				fill={roof}
			/>
			<path
				d={`M${x - 3} ${top}L${x + w / 2} ${top - r}L${x + w + 3} ${top}z`}
				fill="var(--openttd-wall)"
			/>
			<path
				d={`M${x + 5} ${top + 6}h7v8h-7zM${x + w - 12} ${top + 6}h7v8h-7zM${x + w / 2 - 4} ${y}v-12h8v12z`}
				fill="var(--openttd-window)"
			/>
		</g>
	);
}

/** A round temperate tree on a short trunk. */
export function Tree({ s = 1, x, y }: { s?: number; x: number; y: number }) {
	return (
		<g>
			<path
				d={`M${x - 2} ${y}v${-14 * s}h4v${14 * s}z`}
				fill="var(--openttd-trunk)"
			/>
			<circle cx={x} cy={y - 22 * s} fill="var(--openttd-tree)" r={13 * s} />
			<circle
				cx={x - 4 * s}
				cy={y - 26 * s}
				fill="var(--openttd-tree-light)"
				r={6 * s}
			/>
		</g>
	);
}

/** A brick viaduct across the valley, with rails and sleepers on the deck. */
export function Viaduct() {
	let arches = "";
	for (let x = 380; x < 1140; x += 76) {
		arches += `M${x} 344V272h76v72h-10v-30q-28-34-56 0v30z`;
	}
	let sleepers = "";
	for (let x = 384; x < 1180; x += 12) {
		sleepers += `M${x} 260h6v4h-6z`;
	}
	return (
		<g>
			<path d={arches} fill="var(--openttd-brick)" />
			<path
				d="M372 274h784v-12H372zM1156 262l70 82h-22l-64-70z"
				fill="var(--openttd-brick-dark)"
			/>
			<path d={sleepers} fill="var(--openttd-trunk)" />
			<path d="M372 259h800" stroke="var(--openttd-rail)" strokeWidth="3" />
		</g>
	);
}

/** A tank engine with its tender and four coaches, running to the right. */
export function Train() {
	const coaches = [560, 636, 712, 788];
	let windows = "";
	for (const x of coaches) {
		for (let i = 0; i < 5; i += 1) {
			windows += `M${x + 6 + i * 13} 236h8v8h-8z`;
		}
	}
	return (
		<g>
			{coaches.map((x) => (
				<path
					d={`M${x} 256v-26h70v26zM${x - 2} 232q37-10 74 0z`}
					fill="var(--openttd-coach)"
					key={x}
				/>
			))}
			<path d={windows} fill="var(--openttd-coach-window)" />
			<path
				d="M866 256v-20h34v20zM900 256v-32h26v32zM896 226h34v-5h-34zM924 252v-22h40q8 0 8 11t-8 11zM952 230v-14h9v14zM936 230q6-12 12 0z"
				fill="var(--openttd-loco)"
			/>
			<path
				d="M904 230h18v10h-18zM966 256l10 0-6-8z"
				fill="var(--openttd-loco-trim)"
			/>
			<g fill="var(--openttd-rail)">
				<circle cx="876" cy="255" r="5" />
				<circle cx="912" cy="253" r="7" />
				<circle cx="932" cy="253" r="7" />
				<circle cx="954" cy="255" r="5" />
				<circle cx="574" cy="256" r="4" />
				<circle cx="616" cy="256" r="4" />
				<circle cx="650" cy="256" r="4" />
				<circle cx="692" cy="256" r="4" />
				<circle cx="726" cy="256" r="4" />
				<circle cx="768" cy="256" r="4" />
				<circle cx="802" cy="256" r="4" />
				<circle cx="844" cy="256" r="4" />
			</g>
			<path d="M974 236l130-26v56z" fill="var(--openttd-beam)" />
			<circle cx="972" cy="240" fill="var(--openttd-headlamp)" r="4" />
			<g className="game-drift" fill="var(--openttd-smoke)">
				<circle cx="956" cy="204" r="10" />
				<circle cx="936" cy="188" r="14" />
				<circle cx="906" cy="176" r="16" />
				<circle cx="870" cy="170" r="13" />
				<circle cx="840" cy="168" r="9" />
			</g>
		</g>
	);
}

/** A town bus and a goods lorry on the front road. */
export function Vehicles() {
	return (
		<g>
			<path
				d="M612 404v-28q0-6 6-6h86q8 0 10 10v24z"
				fill="var(--openttd-bus)"
			/>
			<path
				d="M622 376h14v10h-14zM642 376h14v10h-14zM662 376h14v10h-14zM682 376h14v10h-14zM700 376h10v12h-10z"
				fill="var(--openttd-coach-window)"
			/>
			<path
				d="M1236 404v-34h60v34zM1296 404v-22h18l8 10v12z"
				fill="var(--openttd-lorry)"
			/>
			<path d="M1300 386h10l6 8h-16z" fill="var(--openttd-coach-window)" />
			<g fill="var(--openttd-rail)">
				<circle cx="632" cy="405" r="7" />
				<circle cx="696" cy="405" r="7" />
				<circle cx="1252" cy="405" r="7" />
				<circle cx="1308" cy="405" r="7" />
			</g>
		</g>
	);
}

/** The coal mine headframe and the power station with its two chimneys. */
export function Industry() {
	return (
		<g>
			<path
				d="M1218 340l26-88h6l26 88h-8l-21-72-21 72zM1196 340v-30h44v30z"
				fill="var(--openttd-steel)"
			/>
			<circle
				cx="1247"
				cy="252"
				fill="none"
				r="11"
				stroke="var(--openttd-steel)"
				strokeWidth="4"
			/>
			<path d="M1262 340q24-30 54 0z" fill="var(--openttd-coal)" />
			<path
				d="M1360 330v-52h84v52zM1444 330v-34l30-14v48zM1452 296v-108h14v108zM1480 296v-90h12v90z"
				fill="var(--openttd-chimney)"
			/>
			<path
				d="M1370 290h10v12h-10zM1392 290h10v12h-10zM1414 290h10v12h-10z"
				fill="var(--openttd-window)"
			/>
			<circle cx="1459" cy="186" fill="var(--openttd-beacon)" r="3" />
			<g fill="var(--openttd-smoke)">
				<circle cx="1462" cy="172" r="10" />
				<circle cx="1476" cy="156" r="13" />
				<circle cx="1494" cy="186" r="9" />
				<circle cx="1506" cy="170" r="12" />
			</g>
		</g>
	);
}
