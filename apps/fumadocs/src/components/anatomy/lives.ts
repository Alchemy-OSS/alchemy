import { type BackupsData, backupsLive } from "./backups-live";
import { type DeployData, deployLive } from "./deploy-live";
import type { Live } from "./runtime";
import { type SleepData, sleepLive } from "./sleep-live";

/** What the build script writes for one figure. */
export interface Figure<Data> {
	data: Data;
	height: number;
	label: string;
	width: number;
}

export interface FigureData {
	backups: BackupsData;
	deploy: DeployData;
	sleep: SleepData;
}

export type FigureId = keyof FigureData;

/** The motion of each figure, by id. */
export const LIVES: {
	[Id in FigureId]: (svg: SVGSVGElement, data: FigureData[Id]) => Live;
} = {
	backups: backupsLive,
	deploy: deployLive,
	sleep: sleepLive,
};
