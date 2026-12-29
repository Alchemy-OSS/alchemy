/** Every load of a run, by what was measured and then by device. */
export type SpeedResults = Record<string, Record<string, number[]>>;

export interface SpeedMeasure {
	/** How a value is written in the table. */
	format: (value: number) => string;
	/** The most it should be, in the unit of the values. */
	limit?: number;
	name: string;
}

export const inSeconds = (ms: number): string => `${(ms / 1000).toFixed(2)} s`;
export const inMs = (ms: number): string => `${Math.round(ms)} ms`;
export const asShift = (shift: number): string => shift.toFixed(3);
export const inKb = (kb: number): string => `${Math.round(kb)} KB`;

export function median(values: readonly number[]): number {
	const sorted = values.toSorted((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

const row = (cells: readonly string[]): string => `| ${cells.join(" | ")} |`;

/** A Markdown table: the median and the slowest load of each measure. */
export function speedTable(
	measures: readonly SpeedMeasure[],
	devices: readonly string[],
	results: SpeedResults
): string {
	const heads = devices.flatMap((device) => [
		`${device}, median`,
		`${device}, slowest`,
	]);
	const lines = measures.map(({ format, limit, name }) => {
		const cells = devices.flatMap((device) => {
			const values = results[name]?.[device] ?? [];
			if (values.length === 0) {
				return ["n/a", "n/a"];
			}
			const middle = median(values);
			const over = limit !== undefined && middle > limit;
			return [
				over ? `**${format(middle)}**` : format(middle),
				format(Math.max(...values)),
			];
		});
		return row([name, limit === undefined ? "" : format(limit), ...cells]);
	});
	return [
		row(["Measured", "Target", ...heads]),
		row(["---", "---", ...heads.map(() => "---")]),
		...lines,
	].join("\n");
}
