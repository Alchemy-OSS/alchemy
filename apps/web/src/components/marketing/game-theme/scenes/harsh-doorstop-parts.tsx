/**
 * Pieces of the Operation: Harsh Doorstop scene: gabion wall runs, a sandbag
 * course, a watchtower with its floodlight, a ridge tent, a six-wheeled cargo
 * truck and coils of wire. Colours are CSS variables (`--harsh-doorstop-*` in
 * themes/harsh-doorstop.css).
 */

/** One path of sandbags in courses, each course offset by half a bag. */
export function bags(x: number, y: number, count: number, rows: number) {
	return Array.from({ length: rows }, (_, row) =>
		Array.from({ length: count - row }, (_bag, index) => {
			const bx = x + index * 26 + row * 13;
			const by = y - row * 11;
			return `M${bx + 4} ${by}h16a5.5 5.5 0 0 1 0 11h-16a5.5 5.5 0 0 1 0-11z`;
		}).join("")
	).join("");
}

/** A run of filled gabion baskets: earth-filled cells behind a wire mesh. */
export function Gabions({ count, x }: { count: number; x: number }) {
	const cells = Array.from({ length: count }, (_, index) => x + index * 28);
	const mesh = cells
		.map((cx) => `M${cx + 9} 300v46M${cx + 18} 300v46`)
		.concat([311, 322, 333].map((y) => `M${x} ${y}h${count * 28}`))
		.join("");
	return (
		<g>
			<path
				d={cells.map((cx) => `M${cx} 346v-46h27v46z`).join("")}
				fill="var(--harsh-doorstop-hesco)"
			/>
			<path
				d={cells
					.filter((_, index) => index % 3 === 1)
					.map((cx) => `M${cx} 346v-46h27v46z`)
					.join("")}
				fill="var(--harsh-doorstop-hesco-shade)"
			/>
			<path
				d={mesh}
				stroke="var(--harsh-doorstop-hesco-mesh)"
				strokeWidth="1.5"
			/>
			<path
				d={`M${x} 300h${count * 28 - 1}v4H${x}z`}
				fill="var(--harsh-doorstop-hesco-mesh)"
			/>
		</g>
	);
}

/** A watchtower on stilts: sandbagged cabin, tin roof and a floodlight. */
export function Watchtower({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} 0)`}>
			<path d="M0 216L120 340H250z" fill="var(--harsh-doorstop-beam)" />
			<path
				d="M-30 346L-22 226M30 346L22 226M-26 300h52M-24 260h48M-26 300l50-40M26 300l-50-40"
				fill="none"
				stroke="var(--harsh-doorstop-tower)"
				strokeWidth="5"
			/>
			<path d="M-34 230h68v-36h-68z" fill="var(--harsh-doorstop-tower-dark)" />
			<path d={bags(-36, 219, 3, 2)} fill="var(--harsh-doorstop-bag)" />
			<path
				d="M-30 196v-26M30 196v-26"
				stroke="var(--harsh-doorstop-tower)"
				strokeWidth="4"
			/>
			<path d="M-44 174l44-14 44 14v6h-88z" fill="var(--harsh-doorstop-roof)" />
			<path d="M-6 160v-14h12v14z" fill="var(--harsh-doorstop-tower-dark)" />
			<path d="M-10 214l-6-10h14l2 10z" fill="var(--harsh-doorstop-lamp)" />
		</g>
	);
}

/** A ridge tent, its guy lines pegged out. */
export function Tent({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} 0)`}>
			<path d="M0 300l20-44h80l20 44z" fill="var(--harsh-doorstop-tent)" />
			<path
				d="M60 300l20-44h20l20 44z"
				fill="var(--harsh-doorstop-tent-dark)"
			/>
			<path
				d="M-14 300L20 256M134 300l-34-44"
				stroke="var(--harsh-doorstop-antenna)"
				strokeWidth="1.5"
			/>
			<path d="M20 300v-20h18v20z" fill="var(--harsh-doorstop-lit)" />
		</g>
	);
}

/** A six-wheeled cargo truck facing left, its bed under a canvas cover. */
export function Truck({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0-22h204v10H0z" fill="var(--harsh-doorstop-truck-dark)" />
			<path d="M2-20V-46l6-14h40l8 8v32z" fill="var(--harsh-doorstop-truck)" />
			<path d="M13-56h30v14H8z" fill="var(--harsh-doorstop-glass)" />
			<path d="M-4-30h10v12H-4z" fill="var(--harsh-doorstop-truck-dark)" />
			<path d="M-2-38h6v5h-6z" fill="var(--harsh-doorstop-lamp)" />
			<path d="M60-22v-12h144v12z" fill="var(--harsh-doorstop-truck)" />
			<path
				d="M62-34v-38q0-8 8-8h124q8 0 8 8v38z"
				fill="var(--harsh-doorstop-canvas)"
			/>
			<path
				d="M98-80v46M134-80v46M170-80v46"
				stroke="var(--harsh-doorstop-truck-dark)"
				strokeWidth="2"
			/>
			<g fill="var(--harsh-doorstop-tyre)">
				{[30, 132, 170].map((cx) => (
					<circle cx={cx} cy="-13" key={cx} r="13" />
				))}
			</g>
		</g>
	);
}

/** Coils of razor wire on pickets, as one path of loops. */
export function wire(x: number, y: number, count: number) {
	return Array.from({ length: count }, (_, index) => {
		const cx = x + index * 20;
		return `M${cx - 14} ${y}a14 12 0 1 0 28 0a14 12 0 1 0-28 0`;
	}).join("");
}
