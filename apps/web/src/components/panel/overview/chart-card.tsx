/** A chart on Overview with its title and current reading above it. */
export function ChartCard({
	title,
	value,
	sub,
	children,
}: {
	title: string;
	value: string;
	sub?: React.ReactNode;
	children: React.ReactNode;
}) {
	return (
		<div className="min-w-0">
			<p className="text-[13px] text-muted-foreground">{title}</p>
			<p className="mt-1 flex items-baseline justify-between gap-2">
				<span className="font-semibold text-2xl tabular-nums tracking-tight">
					{value}
				</span>
				{sub ? (
					<span className="truncate text-[13px] text-muted-foreground tabular-nums">
						{sub}
					</span>
				) : null}
			</p>
			<div className="mt-3">{children}</div>
		</div>
	);
}
