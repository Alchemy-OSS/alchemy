import {
	createHash,
	createSign,
	generateKeyPairSync,
	randomBytes,
} from "node:crypto";

const FLAG_PRESENT = 0x01;
const FLAG_VERIFIED = 0x04;
const FLAG_HAS_KEY = 0x40;

const sha256 = (value: string | Buffer) =>
	createHash("sha256").update(value).digest();

/** CBOR of the few shapes an attestation is made of. */
function cborHead(major: number, length: number): Buffer {
	if (length < 24) {
		return Buffer.from([major * 32 + length]);
	}
	return length < 256
		? Buffer.from([major * 32 + 24, length])
		: Buffer.from([major * 32 + 25, Math.floor(length / 256), length % 256]);
}
const cborBytes = (value: Buffer) =>
	Buffer.concat([cborHead(2, value.length), value]);
const cborText = (value: string) =>
	Buffer.concat([cborHead(3, value.length), Buffer.from(value)]);

/**
 * A passkey device in software (ES256, no attestation), as a browser would
 * answer for it. `verified` is whether it checked the person.
 */
export class PasskeyDevice {
	readonly id = randomBytes(16);
	private counter = 0;
	private readonly keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
	private readonly origin: string;
	verified = true;

	constructor(origin: string) {
		this.origin = origin;
	}

	register(challenge: string) {
		const jwk = this.keys.publicKey.export({ format: "jwk" });
		const coordinate = (value = "") =>
			cborBytes(Buffer.from(value, "base64url"));
		const publicKey = Buffer.concat([
			// { 1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y }
			Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]),
			coordinate(jwk.x),
			Buffer.from([0x22]),
			coordinate(jwk.y),
		]);
		const authData = Buffer.concat([
			this.authData(FLAG_HAS_KEY),
			Buffer.alloc(16),
			Buffer.from([0, this.id.length]),
			this.id,
			publicKey,
		]);
		return {
			...this.credential(),
			response: {
				attestationObject: Buffer.concat([
					cborHead(5, 3),
					cborText("fmt"),
					cborText("none"),
					cborText("attStmt"),
					cborHead(5, 0),
					cborText("authData"),
					cborBytes(authData),
				]).toString("base64url"),
				clientDataJSON: this.clientData("webauthn.create", challenge).toString(
					"base64url"
				),
				transports: ["internal"],
			},
		};
	}

	signIn(challenge: string) {
		const authData = this.authData(0);
		const clientData = this.clientData("webauthn.get", challenge);
		return {
			...this.credential(),
			response: {
				authenticatorData: authData.toString("base64url"),
				clientDataJSON: clientData.toString("base64url"),
				signature: createSign("sha256")
					.update(Buffer.concat([authData, sha256(clientData)]))
					.sign(this.keys.privateKey)
					.toString("base64url"),
			},
		};
	}

	private authData(extraFlags: number): Buffer {
		this.counter += 1;
		const counter = Buffer.alloc(4);
		counter.writeUInt32BE(this.counter);
		const flags =
			FLAG_PRESENT + (this.verified ? FLAG_VERIFIED : 0) + extraFlags;
		return Buffer.concat([
			sha256(new URL(this.origin).hostname),
			Buffer.from([flags]),
			counter,
		]);
	}

	private clientData(type: string, challenge: string): Buffer {
		return Buffer.from(
			JSON.stringify({
				challenge,
				crossOrigin: false,
				origin: this.origin,
				type,
			})
		);
	}

	private credential() {
		const id = this.id.toString("base64url");
		return {
			authenticatorAttachment: "platform",
			clientExtensionResults: {},
			id,
			rawId: id,
			type: "public-key",
		};
	}
}
