import { createHmac } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_PADDING = /[=]+$/;
/** 2^31: dynamic truncation keeps 31 bits (RFC 4226 5.3). */
const TRUNCATE_MODULUS = 2 ** 31;

export function base32Decode(input: string): Buffer {
	let bits = "";
	for (const char of input.replace(BASE32_PADDING, "").toUpperCase()) {
		bits += BASE32.indexOf(char).toString(2).padStart(5, "0");
	}
	const bytes: number[] = [];
	for (let i = 0; i + 8 <= bits.length; i += 8) {
		bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
	}
	return Buffer.from(bytes);
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s). */
export function totp(secret: Buffer, now = Date.now()): string {
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / 30)));
	const digest = createHmac("sha1", secret).update(counter).digest();
	const offset = (digest.at(-1) ?? 0) % 16;
	const code = (digest.readUInt32BE(offset) % TRUNCATE_MODULUS) % 1_000_000;
	return String(code).padStart(6, "0");
}
