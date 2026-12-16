import { z } from "zod";

/**
 * The command of the game container, for images whose own one is not
 * enough. Absent = the image's own command. Part of the config hash; older
 * agents ignore it.
 */
export const ContainerCommandSchema = z
	.array(z.string().min(1).max(255))
	.min(1)
	.max(16);

/**
 * `command` on a terminal of its own (util-linux `script`), its lines still
 * on the container's stdout and stdin. For a game that prints and reads
 * nothing without one. No echo: the panel shows what a user typed, and the
 * agent's own queries must not appear in the console.
 */
export function onTerminal(command: string): string[] {
	return ["script", "-qefc", command, "-E", "never", "/dev/null"];
}
