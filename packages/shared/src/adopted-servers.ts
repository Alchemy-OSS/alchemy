import { z } from "zod";

import { GameIdSchema } from "./games";
import { LocationIdSchema } from "./locations";
import { PlanIdSchema } from "./plans";

/**
 * Adopted servers (#55): a game server on a machine Alchemy did not create,
 * run by the machine's own systemd unit, with an Alchemy agent installed by
 * hand. Alchemy shows it and runs its console, power, files and backups
 * through the agent, and never bills, suspends, puts to sleep, wakes,
 * redeploys or deletes it. Operator sessions, or an operator's API key with
 * `adoptServers` in its scope (which detaches only what it adopted itself):
 *
 *   POST /api/admin/servers/adopt              AdoptServerInput
 *   POST /api/admin/servers/{serverId}/detach  -> DetachServerResponse
 *   POST /api/admin/servers/{serverId}/moved   MoveAdoptedServerInput
 *                                              (operator sessions only)
 *
 * Detaching forgets the server and revokes its agent token; the machine
 * and its files are left as they are.
 */

const OBJECT_ID = /^[a-f\d]{24}$/i;
/** A systemd service name (`tf2.service`, `srcds@main.service`). */
const UNIT = /^[A-Za-z0-9][A-Za-z0-9@._:-]{0,200}\.service$/;
/** Numeric owner of the game files on the machine (`1001:1001`). */
const FILE_OWNER = /^\d{1,10}:\d{1,10}$/;
/** A cloud region name, kept for the record (`eastasia`). */
const REGION = /^[a-z][a-z0-9-]{1,30}$/;

export const AdoptedPortSchema = z.object({
	port: z.number().int().min(1).max(65_535),
	protocol: z.enum(["tcp", "udp"]),
});
export type AdoptedPort = z.infer<typeof AdoptedPortSchema>;

/** `POST /api/admin/servers/adopt`. */
export const AdoptServerInputSchema = z.object({
	/** Required for games with an EULA (400 `eula_required` otherwise). */
	acceptEula: z.literal(true).optional(),
	/**
	 * Owner of the game files on the machine. Without it the agent keeps the
	 * owner the machine gave the game folder (never the game's default).
	 */
	fileOwner: z.string().regex(FILE_OWNER).optional(),
	gameId: GameIdSchema,
	/** The machine's public IPv4 address (players connect to it). */
	ipv4: z.ipv4(),
	/** The Alchemy location shown for the server (nearest one). */
	location: LocationIdSchema,
	name: z.string().trim().min(2).max(48),
	/** Why the server was adopted, for the record. */
	note: z.string().trim().max(500).optional(),
	/** The account the server is listed under. */
	ownerUserId: z.string().regex(OBJECT_ID),
	/** The plan the server is shown as; the game's recommended plan otherwise. */
	planId: PlanIdSchema.optional(),
	/** The ports the game listens on, for the record (nothing is opened). */
	ports: z.array(AdoptedPortSchema).max(16).optional(),
	/** The machine's cloud region, for the record. */
	region: z.string().regex(REGION).optional(),
	/** The systemd unit that runs the game on the machine. */
	unit: z.string().regex(UNIT),
	/** Game settings; generated secrets are filled in as for any server. */
	variables: z.record(z.string(), z.string()).default({}),
});
export type AdoptServerInput = z.infer<typeof AdoptServerInputSchema>;

export const AdoptServerResponseSchema = z.object({
	/**
	 * The agent's token, shown this once: only its hash is stored. The
	 * operator puts it in the agent's settings on the machine.
	 */
	agentToken: z.string(),
	serverId: z.string(),
});
export type AdoptServerResponse = z.infer<typeof AdoptServerResponseSchema>;

/**
 * `POST /api/admin/servers/{serverId}/moved`: where the machine of an adopted
 * server is now. At least one field; the others stay as they are.
 */
export const MoveAdoptedServerInputSchema = AdoptServerInputSchema.pick({
	ipv4: true,
	location: true,
	region: true,
})
	.partial()
	.refine((input) => Boolean(input.ipv4 || input.location || input.region), {
		message: "Give an address, a location or a region",
	});
export type MoveAdoptedServerInput = z.infer<
	typeof MoveAdoptedServerInputSchema
>;

export const MoveAdoptedServerResponseSchema = z.object({
	ipv4: z.string().nullable(),
	location: LocationIdSchema,
	serverId: z.string(),
});
export type MoveAdoptedServerResponse = z.infer<
	typeof MoveAdoptedServerResponseSchema
>;

export const DetachServerResponseSchema = z.object({
	detached: z.literal(true),
	serverId: z.string(),
});
export type DetachServerResponse = z.infer<typeof DetachServerResponseSchema>;
