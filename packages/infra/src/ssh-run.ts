import { createHash } from "node:crypto";
import { createRequire } from "node:module";

/**
 * Runs one root script on a machine over SSH (`sudo -n bash -s`, the script
 * on stdin): how the agent is installed on a machine whose provider takes
 * no first-boot user data (OVH VPS, issue #116). The host key is pinned on
 * first use: a later run refuses any other key.
 */

export interface SshRunInput {
	/** The host key's sha256 (base64) seen before; null: the first run, any key. */
	expectedHostKey: string | null;
	host: string;
	privateKey: string;
	script: string;
	timeoutMs: number;
	username: string;
}

export interface SshRunResult {
	/** The script's exit code (null: it ended on a signal). */
	exitCode: number | null;
	/** sha256 (base64) of the host key the machine presented. */
	hostKey: string;
	/** The end of the script's output (stdout and stderr). */
	output: string;
}

export type SshRunner = (input: SshRunInput) => Promise<SshRunResult>;

const OUTPUT_LIMIT = 4000;

/** What this module uses of `ssh2`'s exec channel. */
interface Ssh2Stream {
	end: (data: string) => void;
	on: (event: string, listener: (value: never) => void) => void;
	stderr: { on: (event: "data", listener: (chunk: Buffer) => void) => void };
}

/** What this module uses of `ssh2` (typed here: `@types/ssh2` brings Node 18's globals into the API's program). */
interface Ssh2 {
	Client: new () => {
		connect: (config: Record<string, unknown>) => void;
		end: () => void;
		exec: (
			command: string,
			callback: (error: Error | undefined, stream: Ssh2Stream) => void
		) => void;
		on: (event: string, listener: (value: never) => void) => void;
	};
	utils: {
		parseKey: (
			key: string
		) => Error | { getPublicSSH: () => Buffer; type: string };
	};
}

let loaded: Ssh2 | null = null;
/** Loaded on first use, from this package's dependencies. */
const ssh2 = (): Ssh2 => {
	loaded ??= createRequire(import.meta.url)("ssh2") as Ssh2;
	return loaded;
};

/** The `authorized_keys` line of a private key's public half. */
export function sshPublicKeyOf(privateKey: string): string {
	const parsed = ssh2().utils.parseKey(privateKey);
	if (parsed instanceof Error) {
		throw new Error("The SSH private key could not be read");
	}
	return `${parsed.type} ${parsed.getPublicSSH().toString("base64")}`;
}

export const runOverSsh: SshRunner = (input) =>
	new Promise((resolve, reject) => {
		const client = new (ssh2().Client)();
		let hostKey = "";
		let output = "";
		const collect = (chunk: Buffer) => {
			output = (output + chunk.toString("utf8")).slice(-OUTPUT_LIMIT);
		};
		const fail = (error: Error) => {
			clearTimeout(timer);
			client.end();
			reject(error);
		};
		const timer = setTimeout(
			() => fail(new Error(`SSH to ${input.host} timed out`)),
			input.timeoutMs
		);
		client.on("error", fail);
		client.on("ready", () => {
			client.exec("sudo -n bash -s", (error, stream) => {
				if (error) {
					fail(error);
					return;
				}
				stream.on("data", collect);
				stream.stderr.on("data", collect);
				stream.on("close", (code: number | null) => {
					clearTimeout(timer);
					client.end();
					resolve({ exitCode: code, hostKey, output });
				});
				stream.end(input.script);
			});
		});
		client.connect({
			host: input.host,
			hostVerifier: (key: Buffer) => {
				hostKey = createHash("sha256").update(key).digest("base64");
				return (
					input.expectedHostKey === null || hostKey === input.expectedHostKey
				);
			},
			privateKey: input.privateKey,
			readyTimeout: Math.min(input.timeoutMs, 60_000),
			username: input.username,
		});
	});
