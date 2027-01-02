/* Where the mark on the active tab is while tabs slide (lib/tab-slide.ts). */

/** A tab's place in its bar, in px. */
export interface Place {
	left: number;
	/** How far the row of this tab is below the first row. */
	row: number;
	width: number;
}

export const mix = (from: number, to: number, share: number) =>
	from + (to - from) * share;

export const px = (value: number) => `${value}px`;

/** The look of a mark that is at `place`. */
export const markStyle = ({ left, row, width }: Place) => ({
	left: px(left),
	marginTop: px(row),
	width: px(width),
});

/** A mark that is `share` of the way from one tab to another. */
export const between = (from: Place, to: Place, share: number): Place => ({
	left: mix(from.left, to.left, share),
	row: mix(from.row, to.row, share),
	width: mix(from.width, to.width, share),
});

/** A mark pressed against the end of its bar, as no tab is on that side. */
export function pressed(at: Place, share: number, left: boolean): Place {
	const less = at.width * share;
	return {
		...at,
		left: left ? at.left : at.left + less,
		width: at.width - less,
	};
}
