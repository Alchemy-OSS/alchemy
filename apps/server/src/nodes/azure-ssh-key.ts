import { generateKeyPairSync } from "node:crypto";

/** The top bit of an SSH mpint's first byte (set = negative, so a zero byte is prepended). */
const SIGN_BIT = 0x80;

/**
 * A fresh RSA public key in OpenSSH form. Azure requires an admin key on a
 * Linux VM; its private half is never kept, so nobody logs in with it
 * (operator break-glass keys, GS_SSH_KEYS, go to root through cloud-init).
 */
export function throwawaySshPublicKey(): string {
	const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
	const jwk = publicKey.export({ format: "jwk" }) as { e: string; n: string };
	const field = (bytes: Buffer) => {
		const length = Buffer.alloc(4);
		length.writeUInt32BE(bytes.length);
		return Buffer.concat([length, bytes]);
	};
	/** An SSH mpint: big-endian, a leading zero when the top bit is set. */
	const mpint = (base64url: string) => {
		const raw = Buffer.from(base64url, "base64url");
		const negative = (raw[0] ?? 0) >= SIGN_BIT;
		return field(negative ? Buffer.concat([Buffer.alloc(1), raw]) : raw);
	};
	const blob = Buffer.concat([
		field(Buffer.from("ssh-rsa")),
		mpint(jwk.e),
		mpint(jwk.n),
	]);
	return `ssh-rsa ${blob.toString("base64")} alchemy-node-throwaway`;
}
