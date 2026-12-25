import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createLogger, registerSecret } from "./log";

const log = createLogger("node-token");

/**
 * An Azure node's agent env: the script writes the file from the VM's
 * userData (packages/infra/src/azure-node-boot.ts). The unit runs it once
 * before the agent starts. Issue #123: a reboot right after a new token was
 * written can still read the old one, and the control plane then refuses
 * the agent for as long as it runs.
 */
export interface NodeEnvPaths {
	file: string;
	script: string;
}

const AZURE_NODE_ENV: NodeEnvPaths = {
	file: "/etc/alchemy-agent/env",
	script: "/usr/local/sbin/alchemy-node-env",
};

/** How long the script may take before the agent goes on with its token. */
const SCRIPT_TIMEOUT_MS = 20_000;
const TOKEN_LINE = /^AGENT_TOKEN=(\S+)$/m;

/**
 * Reads the node's token again from where the node gets it; undefined on a
 * node that has no such script. The answer is null when it could not be read.
 */
export function nodeTokenReader(
	paths: NodeEnvPaths = AZURE_NODE_ENV
): (() => Promise<string | null>) | undefined {
	if (!existsSync(paths.script)) {
		return;
	}
	return async () => {
		const script = Bun.spawn([paths.script], {
			stderr: "ignore",
			stdout: "ignore",
			timeout: SCRIPT_TIMEOUT_MS,
		});
		const code = await script.exited;
		if (code !== 0) {
			log.warn("the node's agent env could not be read again", { code });
			return null;
		}
		const token = TOKEN_LINE.exec(await readFile(paths.file, "utf8"))?.[1];
		if (!token) {
			return null;
		}
		registerSecret(token);
		return token;
	};
}
