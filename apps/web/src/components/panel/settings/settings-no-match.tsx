/** Shown in place of the cards when the search matches nothing. */
export function SettingsNoMatch({
	query,
	onClear,
}: {
	query: string;
	onClear: () => void;
}) {
	return (
		<div className="rounded-xl bg-card px-6 py-12 text-center">
			<p className="font-medium text-sm">No setting matches "{query.trim()}"</p>
			<p className="mt-1 text-[13px] text-muted-foreground">
				Try another word, like port, invite or sleep.
			</p>
			<button
				className="mt-3 rounded-sm text-[13px] underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
				onClick={onClear}
				type="button"
			>
				Clear search
			</button>
		</div>
	);
}
