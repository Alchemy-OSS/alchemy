// Entry of the standalone preview pages (bundled by build.mjs).
import { type FigureData, type FigureId, LIVES } from "../src/components/anatomy/lives";
import { run, SEEK_EVENT } from "../src/components/anatomy/runtime";

declare global {
	interface Window {
		__FIGURE__: { id: FigureId; data: FigureData[FigureId] };
	}
}

const stage = document.querySelector<HTMLElement>(".anatomy");
const svg = stage?.querySelector<SVGSVGElement>("svg");
if (stage && svg) {
	const { id, data } = window.__FIGURE__;
	const live = (LIVES[id] as (svg: SVGSVGElement, data: unknown) => ReturnType<(typeof LIVES)[FigureId]>)(svg, data);
	run(stage, live);
	const query = new URLSearchParams(location.search);
	if (query.has("t")) {
		stage.dispatchEvent(
			new CustomEvent(SEEK_EVENT, {
				detail: { seconds: Number(query.get("t")), hovered: query.has("hover") },
			})
		);
	}
}
