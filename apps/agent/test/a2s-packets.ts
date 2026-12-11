/**
 * Steam A2S replies as real byte buffers, and a UDP server on 127.0.0.1
 * that answers like a Steam game server: S2C_CHALLENGE first, then
 * S2A_INFO / S2A_PLAYER to the request that carries the challenge.
 */

const encoder = new TextEncoder();
const HEADER = [0xff, 0xff, 0xff, 0xff];
const A2S_INFO = 0x54;
const A2S_PLAYER = 0x55;

function cString(value: string): number[] {
	return [...encoder.encode(value), 0];
}

/** Little-endian u16; values above 0xffff keep their low 16 bits. */
function u16(value: number): number[] {
	const view = new DataView(new ArrayBuffer(2));
	view.setUint16(0, value % 0x1_00_00, true);
	return [...new Uint8Array(view.buffer)];
}

function u64(value: bigint): number[] {
	const view = new DataView(new ArrayBuffer(8));
	view.setBigUint64(0, value, true);
	return [...new Uint8Array(view.buffer)];
}

export interface InfoFields {
	appId: number;
	bots: number;
	folder: string;
	game: string;
	/** Extra data (EDF 0x01): the 64-bit game id. */
	gameId?: bigint;
	/** Extra data (EDF 0x80): the game port. */
	gamePort?: number;
	/** Extra data (EDF 0x20): the server tags. */
	keywords?: string;
	map: string;
	max: number;
	name: string;
	players: number;
	/** Extra data (EDF 0x10): the server's SteamID. */
	steamId?: bigint;
	version: string;
}

/** S2A_INFO with the extra data flag and fields, in protocol order. */
export function infoReply(fields: InfoFields): Uint8Array {
	const bytes = [
		...HEADER,
		0x49,
		17,
		...cString(fields.name),
		...cString(fields.map),
		...cString(fields.folder),
		...cString(fields.game),
		...u16(fields.appId),
		fields.players,
		fields.max,
		fields.bots,
		0x64, // dedicated
		0x6c, // linux
		0, // public
		1, // VAC
		...cString(fields.version),
	];
	// The EDF bits are distinct, so adding them sets each one.
	let flags = 0;
	const extra: number[] = [];
	if (fields.gamePort !== undefined) {
		flags += 0x80;
		extra.push(...u16(fields.gamePort));
	}
	if (fields.steamId !== undefined) {
		flags += 0x10;
		extra.push(...u64(fields.steamId));
	}
	if (fields.keywords !== undefined) {
		flags += 0x20;
		extra.push(...cString(fields.keywords));
	}
	if (fields.gameId !== undefined) {
		flags += 0x01;
		extra.push(...u64(fields.gameId));
	}
	return Uint8Array.from([...bytes, flags, ...extra]);
}

export interface PlayerFields {
	duration: number;
	name: string;
	score: number;
}

/** S2A_PLAYER: count, then index, name, int32 LE score, float32 LE seconds. */
export function playersReply(players: readonly PlayerFields[]): Uint8Array {
	const bytes = [...HEADER, 0x44, players.length];
	players.forEach((player, index) => {
		const tail = new DataView(new ArrayBuffer(8));
		tail.setInt32(0, player.score, true);
		tail.setFloat32(4, player.duration, true);
		bytes.push(index, ...cString(player.name), ...new Uint8Array(tail.buffer));
	});
	return Uint8Array.from(bytes);
}

export function challengeReply(challenge: Uint8Array): Uint8Array {
	return Uint8Array.from([...HEADER, 0x41, ...challenge]);
}

export interface FakeA2sServer {
	close: () => void;
	port: number;
	/** Request types received (0x54 info, 0x55 players). */
	requests: number[];
}

/**
 * A Steam game server on 127.0.0.1: every request without the challenge
 * gets S2C_CHALLENGE, a request with it gets `info` or `players` (one
 * datagram each, as Rust sends even long player lists).
 */
export async function fakeA2sServer(replies: {
	info: Uint8Array;
	players: Uint8Array;
}): Promise<FakeA2sServer> {
	const challenge = Uint8Array.from([0x0b, 0xad, 0xf0, 0x0d]);
	const requests: number[] = [];
	const socket = await Bun.udpSocket({
		hostname: "127.0.0.1",
		socket: {
			data(sock, data, port, address) {
				const bytes = new Uint8Array(data);
				const type = bytes[4] ?? 0;
				requests.push(type);
				const tail = bytes.subarray(bytes.length - 4);
				const answered = challenge.every((byte, i) => tail[i] === byte);
				if (!answered) {
					sock.send(challengeReply(challenge), port, address);
				} else if (type === A2S_INFO) {
					sock.send(replies.info, port, address);
				} else if (type === A2S_PLAYER) {
					sock.send(replies.players, port, address);
				}
			},
		},
	});
	return { close: () => socket.close(), port: socket.port, requests };
}
