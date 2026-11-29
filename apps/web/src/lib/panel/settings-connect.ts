/**
 * Values a user copies out of Settings to paste somewhere else: the SFTP
 * command and link, and the address of an extra port.
 */

const TRAILING_PORT = /:(\d{1,5})$/;

/**
 * Host part of a connect address: "play.example.com:25565" gives
 * "play.example.com". An IPv6 address keeps its brackets.
 */
export function addressHost(address: string | null | undefined): string | null {
	const value = address?.trim();
	if (!value) {
		return null;
	}
	if (value.startsWith("[")) {
		const end = value.indexOf("]");
		return end === -1 ? value : value.slice(0, end + 1);
	}
	// A bare IPv6 address has several colons and no port to cut off.
	if (value.split(":").length > 2) {
		return value;
	}
	return value.replace(TRAILING_PORT, "");
}

/** "host:8123" for an extra port, or null while the server has no address. */
export function portAddress(
	host: string | null | undefined,
	port: number
): string | null {
	return host ? `${host}:${port}` : null;
}

export interface SftpTarget {
	host: string | null;
	port: number;
	username: string | null;
}

/** `sftp -P 2022 user@host`, or null until host and username are known. */
export function sftpCommand(target: SftpTarget): string | null {
	if (!(target.host && target.username)) {
		return null;
	}
	return `sftp -P ${target.port} ${target.username}@${target.host}`;
}

/**
 * `sftp://user@host:2022`, the form FileZilla and WinSCP accept in their
 * quick connect box. Null until host and username are known.
 */
export function sftpUrl(target: SftpTarget): string | null {
	if (!(target.host && target.username)) {
		return null;
	}
	return `sftp://${encodeURIComponent(target.username)}@${target.host}:${target.port}`;
}
