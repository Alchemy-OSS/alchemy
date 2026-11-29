/**
 * The backdrop of the Counter-Strike 2 page: an original skyline of a desert
 * town at dusk, in flat layers, with the thin markings of a tactical display
 * over it. Colours are CSS variables (`--cs-*` in game-theme.css).
 */

const GROUND = 360;

/** One palm, drawn around the foot of its trunk. */
function Palm({ flip, x, y }: { flip?: boolean; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y}) scale(${flip ? -1 : 1} 1)`}>
			<path
				d="M0 0c-2-40 2-78 12-112"
				fill="none"
				stroke="currentColor"
				strokeLinecap="round"
				strokeWidth="6"
			/>
			<path d="M12-112c-22-14-48-10-66 8 24-8 44-6 66-8zM12-112c-10-24-34-36-58-30 22 4 40 14 58 30zM12-112c2-26 22-44 48-44-20 10-34 24-48 44zM12-112c20-18 48-18 68-2-26-4-44-2-68 2zM12-112c22-4 44 10 54 32-18-18-32-26-54-32zM12-112c-8 20-28 34-50 36 20-8 34-20 50-36z" />
		</g>
	);
}

/** A crate with crossed slats. */
function Crate({ size, x, y }: { size: number; x: number; y: number }) {
	return (
		<g>
			<rect fill="var(--cs-crate)" height={size} width={size} x={x} y={y} />
			<path
				d={`M${x} ${y}h${size}v${size}h${-size}zM${x} ${y}l${size} ${size}M${x + size} ${y}l${-size} ${size}`}
				fill="none"
				stroke="var(--cs-near)"
				strokeWidth="3"
			/>
		</g>
	);
}

const RULER = Array.from({ length: 81 }, (_, index) => index * 20);
const WINDOWS: [number, number][] = [
	[36, 300],
	[96, 300],
	[212, 268],
	[272, 268],
	[592, 300],
	[640, 300],
	[730, 274],
	[850, 274],
	[940, 316],
	[1010, 316],
	[1110, 280],
	[1160, 280],
	[1440, 300],
	[1520, 316],
];

export function DustScene() {
	return (
		<svg
			aria-hidden
			className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
			preserveAspectRatio="xMidYMax slice"
			viewBox="0 0 1600 440"
		>
			{/* The sun, ringed like a sight. */}
			<circle cx="930" cy="250" fill="var(--cs-sun)" r="92" />
			<g fill="none" stroke="var(--cs-accent)" strokeWidth="2">
				<circle cx="930" cy="250" opacity="0.8" r="128" />
				<circle
					cx="930"
					cy="250"
					opacity="0.35"
					r="170"
					strokeDasharray="2 10"
				/>
				<path d="M930 96v-44M930 448v-44M776 250h-44M1128 250h-44" />
			</g>

			{/* A map of the town, as a radar would show it. */}
			<g
				className="game-hero-only max-lg:hidden"
				transform="translate(1350 126)"
			>
				<circle fill="var(--cs-radar)" r="84" />
				<g fill="none" stroke="var(--cs-line)" strokeWidth="1.5">
					<circle r="84" />
					<circle opacity="0.5" r="48" />
					<path d="M-84 0h168M0-84v168" opacity="0.5" />
					<path d="M-50-34h34v24h-34zM-6-52h40v30h-40zM14 2h44v26h-44zM-46 14h38v34h-38z" />
				</g>
				<path
					className="game-sweep"
					d="M0 0V-84A84 84 0 0 1 59.4-59.4z"
					fill="var(--cs-accent)"
					opacity="0.22"
				/>
				<circle cx="-30" cy="-20" fill="var(--cs-accent)" r="4" />
				<circle cx="22" cy="-34" fill="var(--cs-accent)" r="4" />
				<circle cx="34" cy="16" fill="var(--cs-ct)" r="4" />
				<circle cx="-22" cy="32" fill="var(--cs-ct)" r="4" />
				<circle cx="-34" cy="38" fill="var(--cs-ct)" r="4" />
			</g>

			{/* The far roofs, a dome and a tower. */}
			<g fill="var(--cs-far)">
				<path d="M0 440V292h64v-18h92v22h58v-40h96v30h44v-34h30a52 52 0 0 1 104 0h30v44h70v-26h110v-30h84v44h60v-64h36v-14h28v14h36v70h90v-32h120v24h64v-44h100v36h70v-22h90v-12h124v232z" />
				<rect height="28" width="4" x="434" y="174" />
				<circle cx="436" cy="172" r="5" />
				<path d="M888 208l6-22 6 22z" />
			</g>

			{/* The nearer houses. */}
			<path
				d="M0 440V316h180v-30h150v40h50v-66h170v24h30v42h120v-52h40v-20h110v20h40v62h160v-36h130v-44h190v70h80v-28h150v166z"
				fill="var(--cs-mid)"
			/>
			<g fill="var(--cs-arch)">
				<path d="M400 360v-46a15 15 0 0 1 30 0v46zM450 360v-46a15 15 0 0 1 30 0v46zM500 360v-46a15 15 0 0 1 30 0v46z" />
				<path d="M756 360v-52a36 36 0 0 1 72 0v52z" />
				<path d="M1240 360v-56a17 17 0 0 1 34 0v56zM1296 360v-56a17 17 0 0 1 34 0v56zM1352 360v-56a17 17 0 0 1 34 0v56z" />
			</g>
			<g fill="var(--cs-light)">
				{WINDOWS.map(([x, y]) => (
					<rect height="14" key={`${x}-${y}`} width="9" x={x} y={y} />
				))}
			</g>
			<g fill="none" stroke="var(--cs-near)" strokeWidth="1.5">
				<path d="M330 290q26 22 50-28M550 262q42 30 90 22M890 276q60 36 160 26M1180 300q20 16 40-42" />
				<path d="M700 274v-40M700 240h-14M700 248h14M1410 256v-46M1410 216l16-10M1410 224l-16-10" />
			</g>
			<g fill="var(--cs-accent)">
				<circle cx="356" cy="282" r="4" />
				<circle cx="596" cy="280" r="4" />
				<circle cx="968" cy="298" r="4" />
				<path
					d="M196 318h96l12 16H184zM1066 302h84l10 14h-104z"
					opacity="0.85"
				/>
			</g>

			<g className="text-(--cs-near)" fill="currentColor">
				<Palm x={610} y={GROUND} />
				<Palm flip x={1196} y={GROUND} />
			</g>

			{/* Up front: a marked wall, crates, barrels and sandbags. */}
			<g fill="var(--cs-near)">
				<path d="M0 440V248h20v-12h30v12h40v-12h30v12h40v-12h30v12h44v192z" />
				<rect height="80" width="1600" y={GROUND} />
				<path d="M1452 440V286h148v154z" />
			</g>
			<rect fill="var(--cs-ground)" height="5" width="1600" y={GROUND} />
			<g fill="none" stroke="var(--cs-accent)" strokeWidth="4">
				<rect height="64" width="64" x="60" y="274" />
				<path d="M78 322l14-36 14 36M83 310h18" strokeLinejoin="round" />
				<path d="M140 306h44M170 294l14 12-14 12" strokeLinejoin="round" />
			</g>
			<Crate size={64} x={300} y={296} />
			<Crate size={40} x={364} y={320} />
			<Crate size={44} x={312} y={252} />
			<Crate size={72} x={1290} y={288} />
			<Crate size={48} x={1362} y={312} />
			<g>
				<rect
					fill="var(--cs-crate)"
					height="52"
					rx="5"
					width="36"
					x="1130"
					y="308"
				/>
				<rect
					fill="var(--cs-crate)"
					height="52"
					rx="5"
					width="36"
					x="474"
					y="308"
				/>
				<path
					d="M1130 322h36M1130 344h36M474 322h36M474 344h36"
					stroke="var(--cs-near)"
					strokeWidth="3"
				/>
			</g>
			<g fill="var(--cs-crate)" stroke="var(--cs-near)" strokeWidth="2">
				<ellipse cx="664" cy="352" rx="24" ry="9" />
				<ellipse cx="710" cy="352" rx="24" ry="9" />
				<ellipse cx="756" cy="352" rx="24" ry="9" />
				<ellipse cx="687" cy="337" rx="24" ry="9" />
				<ellipse cx="733" cy="337" rx="24" ry="9" />
			</g>

			{/* A measuring line along the ground. */}
			<path
				d={RULER.map(
					(x, index) => `M${x} 404v${index % 5 === 0 ? 14 : 7}`
				).join("")}
				opacity="0.5"
				stroke="var(--cs-line)"
				strokeWidth="1.5"
			/>
		</svg>
	);
}
