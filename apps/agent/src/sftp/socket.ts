import type { Server as NetServer, Socket } from "node:net";
import type { AuthContext, Connection } from "ssh2";
import { createLogger } from "../log";

const log = createLogger("sftp");

/** A closed connection's socket is destroyed after this if the peer lingers. */
const SOCKET_CLOSE_GRACE_MS = 1000;

export function peerKey(address: string | undefined, port: number | undefined) {
	return `${address ?? ""}\u0000${port ?? 0}`;
}

export function listenOn(
	server: NetServer,
	port: number,
	host: string
): Promise<boolean> {
	return new Promise<boolean>((resolve) => {
		const onError = (error: Error) => {
			log.debug("SFTP listen failed", { error: error.message, host, port });
			resolve(false);
		};
		server.once("error", onError);
		server.listen(port, host, () => {
			server.off("error", onError);
			resolve(true);
		});
	});
}

/**
 * `Connection.end()` only half-closes the socket, so a peer that never
 * answers the FIN (an idle flood socket) would keep it open forever: the
 * socket is destroyed after a short grace that lets the disconnect flush.
 */
export function hardClose(client: Connection, socket: Socket): void {
	try {
		client.end();
	} catch {
		// already closed
	}
	setTimeout(() => socket.destroy(), SOCKET_CLOSE_GRACE_MS).unref?.();
}

export function safeReject(ctx: AuthContext): void {
	try {
		ctx.reject(["password"]);
	} catch {
		// connection already gone
	}
}
