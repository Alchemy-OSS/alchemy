/**
 * Minecraft Java joins: a session per connection, routed by the address
 * the player connected to (a Floating IP on this waker) or, for a sleeping
 * Flex server (#49), by the host its handshake names: that server's DNS
 * points at the waker's own address, shared by every such server.
 */
import { GAMES } from "@alchemy/shared/games";
import type { WakerAssignment } from "@alchemy/shared/waker";

import { portRole, servesPort } from "./assignment";
import { concatBytes } from "./bytes";
import type { TcpConnectionHandler, TcpStep } from "./listeners/tcp";
import {
	decodeVarInt,
	JAVA_MAX_INPUT_BYTES,
	MinecraftJavaSession,
	parseJavaPacket,
	readJavaString,
} from "./protocols/minecraft-java";
import type { AssignmentRegistry } from "./registry";
import type { SleepReason } from "./texts";

/** What a Java join needs of the waker. */
export interface JavaJoinDeps {
	/** The reason shown for a sleeping server that does not wake on join. */
	reasonOf: (assignment: WakerAssignment) => SleepReason | undefined;
	/** A player tried to join the server behind `ip`. */
	wake: (ip: string, username: string | undefined) => void;
}

const LEGACY_PING = 0xfe;
const CLOSE: TcpStep = { close: true, replies: [] };
const WAIT: TcpStep = { close: false, replies: [] };

/**
 * An assignment the waker answers by its IP. One joined by name has an IP
 * that is not routed here: it gets no interface address and no UDP socket.
 */
export const routedByIp = (assignment: WakerAssignment): boolean =>
	!assignment.hostnames?.length;

/**
 * The host a client names in its handshake, normalized: lower case, no
 * trailing dot, no Forge marker (`host\0FML…\0`). Undefined while the
 * handshake is incomplete; null when the bytes are no handshake (a legacy
 * ping included: a sleeping Flex server is not listed to pre-1.7 clients).
 */
export function javaHandshakeHost(
	bytes: Uint8Array
): string | null | undefined {
	// The legacy (pre-1.7) ping names no host, as `MinecraftJavaSession` reads it.
	if (bytes[0] === LEGACY_PING) {
		return null;
	}
	try {
		const packet = parseJavaPacket(bytes);
		if (!packet) {
			return bytes.length > JAVA_MAX_INPUT_BYTES ? null : undefined;
		}
		const protocol =
			packet.id === 0x00 ? decodeVarInt(packet.payload, 0) : null;
		if (!protocol) {
			return null;
		}
		const host = readJavaString(packet.payload.subarray(protocol.size));
		const name = (host.split("\0")[0] ?? "").trim().toLowerCase();
		return name.endsWith(".") ? name.slice(0, -1) : name;
	} catch {
		return null;
	}
}

/** A Minecraft Java session for `assignment`'s server. */
export function javaJoinHandler(
	assignment: WakerAssignment,
	deps: JavaJoinDeps
): TcpConnectionHandler {
	const session = new MinecraftJavaSession({
		disabledReason: deps.reasonOf(assignment),
		maxPlayers: assignment.maxPlayers,
		state: assignment.state,
	});
	return {
		onData: (chunk) => {
			const step = session.push(chunk);
			if (step.wake) {
				deps.wake(assignment.ip, step.wake.username);
			}
			return { close: step.close, replies: step.replies };
		},
	};
}

/**
 * A connection to the waker's own address on `port`: buffered until the
 * handshake names a host, then answered as that host's sleeping server.
 * An unknown host (or no handshake) is closed without a reply.
 */
export function hostRoutedHandler(
	registry: AssignmentRegistry,
	port: number,
	deps: JavaJoinDeps
): TcpConnectionHandler {
	let buffered: Uint8Array = new Uint8Array(0);
	let session: TcpConnectionHandler | null = null;
	return {
		onData: (chunk) => {
			if (session) {
				return session.onData(chunk);
			}
			buffered = concatBytes([buffered, chunk]);
			const host = javaHandshakeHost(buffered);
			if (host === undefined) {
				return WAIT;
			}
			const assignment = host ? registry.byHostname(host) : undefined;
			if (
				!(
					assignment &&
					GAMES[assignment.gameId].family === "minecraft-java" &&
					servesPort(assignment, port, "tcp") &&
					portRole(assignment.gameId, port, "tcp") === "game"
				)
			) {
				return CLOSE;
			}
			session = javaJoinHandler(assignment, deps);
			return session.onData(buffered);
		},
	};
}
