import { stat } from "node:fs/promises";

/**
 * The game unpacks a `.bz2` in memory, and some clients refuse one that
 * unpacks to more than this. A larger file is published as it is, which
 * the game asks for next.
 */
export const MAX_PACKED_SOURCE_BYTES = 150_000_000;

const COMPRESS_TIMEOUT_MS = 5 * 60_000;

/** Pack `source` into `target`; false when this machine cannot. */
export type Compressor = (source: string, target: string) => Promise<boolean>;

/** The system's `bzip2`. */
export const systemBzip2: Compressor = async (source, target) => {
	const bin = Bun.which("bzip2");
	if (!bin) {
		return false;
	}
	const proc = Bun.spawn([bin, "-9", "-c"], {
		env: {},
		killSignal: "SIGKILL",
		stderr: "ignore",
		stdin: Bun.file(source),
		stdout: Bun.file(target),
		timeout: COMPRESS_TIMEOUT_MS,
	});
	if ((await proc.exited) !== 0) {
		return false;
	}
	return (await stat(target)).size > 0;
};
