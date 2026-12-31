import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import type { PlatformSecret } from "./secret-box";

const TicketSchema = z.object({
	/** The agent's own id of the upload. */
	agentUploadId: z.string(),
	path: z.string(),
	serverId: z.string(),
	size: z.number(),
	userId: z.string(),
});
export type UploadTicket = z.infer<typeof TicketSchema>;

function signature(payload: string, secret: string): Buffer {
	return createHmac("sha256", secret)
		.update(`upload-ticket:v1|${payload}`)
		.digest();
}

/**
 * The upload id a client gets (#295). It carries what the API must remember
 * of an upload in parts, signed, so an upload goes on when the API restarts
 * between two parts and the next part reaches another instance.
 */
export function sealUploadTicket(
	ticket: UploadTicket,
	secrets: readonly PlatformSecret[]
): string {
	const [current] = secrets;
	if (!current) {
		throw new Error("No platform secret to sign an upload with");
	}
	const payload = Buffer.from(JSON.stringify(ticket)).toString("base64url");
	return `${payload}.${signature(payload, current.value).toString("base64url")}`;
}

/** The upload behind an id, or null when the id is not one of this user and server. */
export function openUploadTicket(
	id: string,
	owner: Pick<UploadTicket, "serverId" | "userId">,
	secrets: readonly PlatformSecret[]
): UploadTicket | null {
	const [payload = "", mac = ""] = id.split(".");
	const presented = Buffer.from(mac, "base64url");
	const valid = secrets.some(({ value }) => {
		const expected = signature(payload, value);
		return (
			expected.length === presented.length &&
			timingSafeEqual(expected, presented)
		);
	});
	if (!valid) {
		return null;
	}
	const ticket = TicketSchema.parse(
		JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))
	);
	return ticket.serverId === owner.serverId && ticket.userId === owner.userId
		? ticket
		: null;
}
